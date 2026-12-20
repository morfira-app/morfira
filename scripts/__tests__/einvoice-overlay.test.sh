#!/usr/bin/env bash
# Guard for the validation-service overlay (docker-compose.morfira.einvoice.yml, Apps ADR 0316).
#
# The connection between Apps backend and validation service stands in four files: overlay (address),
# Dockerfile (port), base Compose (passing the variable through) and config.ts (reading). If one
# of them breaks, the `e_invoice` step keeps producing invoices — and reports “nicht geprüft” (not validated). No error
# anyone notices; exactly why this guard exists.
#
# Also: the service belongs only in the Apps network, without a published port, and the rule set against
# which it validates is pinned by checksum — a different rule set would be a different verdict.
#
#   Usage: scripts/__tests__/einvoice-overlay.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

OVERLAY="docker-compose.morfira.einvoice.yml"
DOCKERFILE="morfira-einvoice-validator/Dockerfile"
BASE="docker-compose.morfira.yml"
CONFIG="morfira-apps/apps/backend/src/config.ts"

echo "== einvoice-overlay =="
for f in "$OVERLAY" "$DOCKERFILE" "$BASE" "$CONFIG"; do
  [[ -f "$f" ]] || { echo "  ✗ $f fehlt"; exit 1; }
done

FACTS="$(python3 - <<'PY' 2>&1
import yaml
o = yaml.safe_load(open('docker-compose.morfira.einvoice.yml'))['services']
v = o['einvoice-validator']
url = (o.get('apps-backend', {}).get('environment') or {}).get('EINVOICE_VALIDATOR_URL', '')
base = yaml.safe_load(open('docker-compose.morfira.yml'))['services']['apps-backend']['environment']
print(f"url={url}")
print(f"netze={','.join(sorted(v.get('networks') or []))}")
print(f"ports={'ja' if v.get('ports') else 'nein'}")
print(f"mem_limit={'ja' if v.get('mem_limit') else 'nein'}")
print(f"restart={v.get('restart')}")
print(f"logging={'ja' if (v.get('logging') or {}).get('options', {}).get('max-size') else 'nein'}")
print(f"read_only={v.get('read_only')}")
print(f"cap_drop={','.join(v.get('cap_drop') or [])}")
print(f"basis_reicht_durch={'ja' if 'EINVOICE_VALIDATOR_URL' in base else 'nein'}")
PY
)"
fact() { grep -oP "^$1=\K.*" <<< "$FACTS"; }

URL="$(fact url)"
PORT_DF="$(grep -oP '"-P",\s*"\K[0-9]+' "$DOCKERFILE" | head -1)"
is "Overlay-Adresse zeigt auf Dienst und Port aus dem Dockerfile" "$URL" "http://einvoice-validator:${PORT_DF:-?}"
is "nur im Apps-Netz" "$(fact netze)" "apps-net"
is "kein veröffentlichter Port" "$(fact ports)" "nein"
is "Speichergrenze" "$(fact mem_limit)" "ja"
is "startet nach Neustart wieder" "$(fact restart)" "unless-stopped"
is "Logs gedeckelt" "$(fact logging)" "ja"
is "schreibgeschütztes Dateisystem" "$(fact read_only)" "True"
is "gibt alle Capabilities ab" "$(fact cap_drop)" "ALL"
is "Basis-Compose reicht EINVOICE_VALIDATOR_URL ans Backend" "$(fact basis_reicht_durch)" "ja"
if grep -q "env\['EINVOICE_VALIDATOR_URL'\]" "$CONFIG"; then ok "config.ts liest EINVOICE_VALIDATOR_URL"
else bad "config.ts liest EINVOICE_VALIDATOR_URL" "env['EINVOICE_VALIDATOR_URL']" "nicht gefunden"; fi

# Every download in the build carries a checksum.
ADDS="$(grep -cE '^ADD[[:space:]]' "$DOCKERFILE")"
CHECKED="$(grep -cE '^ADD[[:space:]]+--checksum=sha256:' "$DOCKERFILE")"
is "alle Downloads mit Prüfsumme ($ADDS ADD)" "$CHECKED" "$ADDS"
[[ "$ADDS" -ge 2 ]] && ok "Validator und Konfiguration werden geladen" || bad "zwei Downloads" "2" "$ADDS"

echo "== $PASS/$TOTAL =="
[[ $PASS -eq $TOTAL ]]
