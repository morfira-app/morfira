#!/usr/bin/env bash
# Guard for the embedder overlay (docker-compose.morfira.embedder.yml).
#
# The occasion is an error from operation: the service was configured, healthy and reachable —
# and the first move still failed after zero sections, because Core's batch size (64) was larger
# than the one the service accepts (16). HTTP 413, one line of error message, 523 sections not
# moved. This dependency stands in two files in two subprojects; without a guard nobody finds it
# again.
#
# Also checked is what makes the service operable at all: memory limit, healthcheck
# and a named volume for the weights — without it every `up --build` reloads them.
#
#   Usage: scripts/__tests__/embedder-overlay.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

OVERLAY="docker-compose.morfira.embedder.yml"
MIGRATION="morfira-core/backend/app/knowledge/migration.py"

echo "== embedder-overlay =="

[[ -f "$OVERLAY" ]]   || { echo "  ✗ $OVERLAY fehlt"; exit 1; }
[[ -f "$MIGRATION" ]] || { echo "  ✗ $MIGRATION fehlt"; exit 1; }

# Core's batch size against the one the service accepts.
KERN_BATCH="$(grep -oP '^BATCH_SIZE\s*=\s*\K[0-9]+' "$MIGRATION" | head -1)"
DIENST_BATCH="$(python3 -c "
import yaml
cmd = yaml.safe_load(open('$OVERLAY'))['services']['embedder']['command']
cmd = [str(x) for x in cmd]
print(cmd[cmd.index('--max-client-batch-size') + 1] if '--max-client-batch-size' in cmd else '')" 2>/dev/null)"

[[ -n "$KERN_BATCH" ]]   || bad "Cores BATCH_SIZE gefunden" "eine Zahl" "nichts"
[[ -n "$DIENST_BATCH" ]] || bad "--max-client-batch-size gesetzt" "eine Zahl" "nichts"
if [[ -n "$KERN_BATCH" && -n "$DIENST_BATCH" ]]; then
  if (( DIENST_BATCH >= KERN_BATCH )); then
    ok "Dienst nimmt Cores Losgröße an ($DIENST_BATCH ≥ $KERN_BATCH)"
  else
    bad "Dienst nimmt Cores Losgröße an" ">= $KERN_BATCH (BATCH_SIZE in migration.py)" "$DIENST_BATCH"
  fi
fi

# Operability: limits, health, persistence, and the model from the same variable.
python3 - <<'PY' > /tmp/embedder-overlay-facts.$$ 2>/dev/null
import yaml
s = yaml.safe_load(open('docker-compose.morfira.embedder.yml'))['services']['embedder']
cmd = [str(x) for x in s.get('command') or []]
vols = [str(v) for v in s.get('volumes') or []]
print(f"mem_limit={'ja' if s.get('mem_limit') else 'nein'}")
print(f"healthcheck={'ja' if s.get('healthcheck') else 'nein'}")
print(f"restart={s.get('restart')}")
print(f"logging={'ja' if (s.get('logging') or {}).get('options', {}).get('max-size') else 'nein'}")
print(f"volume_benannt={'ja' if any(v.startswith('embedder_models:') for v in vols) else 'nein'}")
print(f"modell_aus_variable={'ja' if any('CORE_EMBED_MODEL' in c for c in cmd) else 'nein'}")
print(f"auto_truncate={'ja' if '--auto-truncate' in cmd else 'nein'}")
PY
. /tmp/embedder-overlay-facts.$$ ; rm -f /tmp/embedder-overlay-facts.$$
is "Speichergrenze gesetzt (ein Fehlversuch nahm 13,8 GB)" "$mem_limit" "ja"
is "Healthcheck vorhanden"                                 "$healthcheck" "ja"
is "Dauer-Service mit unless-stopped"                      "$restart" "unless-stopped"
is "Log-Rotation gedeckelt"                                "$logging" "ja"
is "Gewichte auf benanntem Volume"                         "$volume_benannt" "ja"
is "Modell kommt aus CORE_EMBED_MODEL"                     "$modell_aus_variable" "ja"
is "überlange Abschnitte werden gekürzt"                   "$auto_truncate" "ja"

echo
echo "  $PASS/$TOTAL"
[[ "$PASS" == "$TOTAL" ]] || exit 1
