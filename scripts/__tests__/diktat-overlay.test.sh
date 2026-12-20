#!/usr/bin/env bash
# Guard for the dictation overlay (docker-compose.morfira.diktat.yml, Apps ADR 0522).
#
# The service turns sound into text. Three things must never break silently:
#   1. The network without egress. The sound of a human does not leave the house; a network with egress
#      would turn the promise into a claim. Only the one-off service that fetches the model has egress —
#      and it runs only on demand (profile), never in continuous operation.
#   2. The connection Apps backend → service (overlay sets address and model, base Compose passes
#      both through, config.ts reads it). If one breaks, only the button is missing in the notebook.
#   3. One model for all three: the loader fetches what the backend asks for — and the voices (one per
#      interface language) that the backend names.
#
#   Usage: scripts/__tests__/diktat-overlay.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

OVERLAY="docker-compose.morfira.diktat.yml"
BASE="docker-compose.morfira.yml"
CONFIG="morfira-apps/apps/backend/src/config.ts"
SKRIPT="scripts/enable-diktat.sh"

echo "== diktat-overlay =="
for f in "$OVERLAY" "$BASE" "$CONFIG" "$SKRIPT"; do
  [[ -f "$f" ]] || { echo "  ✗ $f fehlt"; exit 1; }
done

FACTS="$(python3 - <<'PY' 2>&1
import re, yaml
d = yaml.safe_load(open('docker-compose.morfira.diktat.yml'))
o = d['services']
t, lader, init = o['transkription'], o['diktat-modell'], o['diktat-modell-init']
be = o.get('apps-backend', {})
base = yaml.safe_load(open('docker-compose.morfira.yml'))
base_env = base['services']['apps-backend']['environment']
netz = (d.get('networks') or {}).get('diktat-net') or {}
vol = lambda s: sorted(v.split(':')[0] for v in (s.get('volumes') or []) if not v.startswith(('.', '/')))
digest = re.compile(r':[^:@/]+@sha256:[0-9a-f]{64}$')
print(f"url={(be.get('environment') or {}).get('TRANSKRIPTION_URL', '')}")
print(f"netze={','.join(sorted(t.get('networks') or []))}")
print(f"intern={netz.get('internal')}")
print(f"backend_im_netz={'ja' if 'diktat-net' in (be.get('networks') or {}) else 'nein'}")
print(f"ports={'ja' if t.get('ports') else 'nein'}")
print(f"mem_limit={'ja' if t.get('mem_limit') else 'nein'}")
print(f"restart={t.get('restart')}")
print(f"logging={'ja' if (t.get('logging') or {}).get('options', {}).get('max-size') else 'nein'}")
print(f"cap_drop={','.join(t.get('cap_drop') or [])}")
print(f"offline={(t.get('environment') or {}).get('HF_HUB_OFFLINE')}")
print(f"ui={(t.get('environment') or {}).get('ENABLE_UI')}")
print(f"gepinnt={'ja' if all(digest.search(s.get('image', '')) for s in (t, lader, init)) else 'nein'}")
print(f"ein_abbild={'ja' if len({s.get('image') for s in (t, lader, init)}) == 1 else 'nein'}")
print(f"lader_profil={','.join(lader.get('profiles') or [])}")
print(f"lader_restart={lader.get('restart')}")
print(f"lader_im_internen_netz={'ja' if 'diktat-net' in (lader.get('networks') or []) else 'nein'}")
print(f"init_user={init.get('user')}")
print(f"init_netz={init.get('network_mode')}")
ziel = [v.split(':')[1] for v in (init.get('volumes') or [])]
print(f"init_pfad_frei={'ja' if ziel and not any(z.startswith('/home/') for z in ziel) else 'nein'}")
print(f"wartet_auf_init={(t.get('depends_on') or {}).get('diktat-modell-init', {}).get('condition')}")
print(f"ein_volume={'ja' if vol(t) == vol(lader) == vol(init) == ['diktat_models'] else 'nein'}")
print(f"modell_dienst={(be.get('environment') or {}).get('TRANSKRIPTION_MODEL', '')}")
print(f"modell_lader={(lader.get('environment') or {}).get('DIKTAT_MODEL', '')}")
print(f"basis_reicht_durch={'ja' if 'TRANSKRIPTION_URL' in base_env and 'TRANSKRIPTION_MODEL' in base_env else 'nein'}")
no_proxy = base['x-ausgehender-proxy']['NO_PROXY']
print(f"no_proxy={'ja' if ',transkription,' in no_proxy else 'nein'}")
binds = [v for v in (lader.get('volumes') or []) if v.startswith(('.', '/'))]
print(f"stimme_skript={'ja' if binds == ['./scripts/lib/vorlesen_stimme.py:/opt/morfira/vorlesen_stimme.py:ro'] else 'nein'}")
print(f"stimme_aufruf={'ja' if '/opt/morfira/vorlesen_stimme.py' in ' '.join(lader.get('entrypoint') or []) else 'nein'}")
import importlib.util
spec = importlib.util.spec_from_file_location('vorlesen_stimme', 'scripts/lib/vorlesen_stimme.py')
mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
ts = open('morfira-apps/apps/backend/src/services/transkription/vorlesen.ts').read()
ts_stimmen = {m.group(1): (m.group(2), m.group(3)) for m in re.finditer(
    r"(\w+):\s*\{\s*modell:\s*'([^']+)',\s*stimme:\s*'([^']+)',?\s*\}", ts)}
py_stimmen = {s['sprache']: s['ziel'] for s in mod.STIMMEN}
print(f"stimme_sprachen_py={','.join(sorted(py_stimmen))}")
print(f"stimme_sprachen_ts={','.join(sorted(ts_stimmen))}")
print(f"stimme_repos_gleich={'ja' if py_stimmen and py_stimmen == {k: v[0] for k, v in ts_stimmen.items()} else 'nein'}")
def schema(sprache, repo, stimme):
    teile = repo.split('/')[-1].split('-')
    return len(teile) == 4 and teile[0] == 'piper' and teile[1][:2] == sprache and teile[2] == stimme
print(f"stimme_schema={'ja' if ts_stimmen and all(schema(k, r, st) for k, (r, st) in ts_stimmen.items()) else 'nein'}")
print(f"stimme_fassung={'ja' if all(re.fullmatch(r'[0-9a-f]{40}', s['fassung']) for s in mod.STIMMEN) else 'nein'}")
print(f"stimme_pruefsummen={'ja' if all(len(s['dateien']) == 2 and all(re.fullmatch(r'[0-9a-f]{64}', h) for _q, h in s['dateien'].values()) for s in mod.STIMMEN) else 'nein'}")
PY
)"
fact() { grep -oP "^$1=\K.*" <<< "$FACTS"; }

is "Overlay-Adresse zeigt auf den Dienst" "$(fact url)" "http://transkription:8000"
is "Dienst nur im Netz diktat-net" "$(fact netze)" "diktat-net"
is "diktat-net hat keinen Ausgang (internal)" "$(fact intern)" "True"
is "Apps-Backend hängt im diktat-net (der Aufrufer)" "$(fact backend_im_netz)" "ja"
is "kein veröffentlichter Port" "$(fact ports)" "nein"
is "Speichergrenze" "$(fact mem_limit)" "ja"
is "startet nach Neustart wieder" "$(fact restart)" "unless-stopped"
is "Logs gedeckelt" "$(fact logging)" "ja"
is "gibt alle Capabilities ab" "$(fact cap_drop)" "ALL"
is "fragt den Modell-Hub gar nicht erst (offline)" "$(fact offline)" "1"
is "ohne eigene Bedienoberfläche" "$(fact ui)" "false"
is "Abbild mit Version und Digest" "$(fact gepinnt)" "ja"
is "drei Dienste, ein Abbild" "$(fact ein_abbild)" "ja"
is "der Lader läuft nur auf Zuruf (Profil)" "$(fact lader_profil)" "diktat-modell"
is "der Lader ist ein Einmal-Dienst" "$(fact lader_restart)" "no"
is "der Lader hängt nicht im Netz des Dienstes" "$(fact lader_im_internen_netz)" "nein"
is "das Volume übergibt root" "$(fact init_user)" "0"
# root without DAC_OVERRIDE does not get through a foreign home directory (mode 750).
is "die Übergabe hängt das Volume nicht unter /home ein" "$(fact init_pfad_frei)" "ja"
is "die Übergabe hat kein Netz" "$(fact init_netz)" "none"
is "der Dienst wartet auf die Übergabe" "$(fact wartet_auf_init)" "service_completed_successfully"
is "Dienst, Lader und Übergabe teilen ein Volume" "$(fact ein_volume)" "ja"
is "Backend und Lader meinen dasselbe Modell" "$(fact modell_dienst)" "$(fact modell_lader)"
is "Basis-Compose reicht Adresse und Modell ans Backend" "$(fact basis_reicht_durch)" "ja"
is "der Dienst steht in NO_PROXY" "$(fact no_proxy)" "ja"
# Read aloud (Apps ADR 0575): the loader stores the voice under the name that the backend names.
is "der Lader bindet das Stimmen-Skript nur lesend ein" "$(fact stimme_skript)" "ja"
is "der Lader ruft das Stimmen-Skript auf" "$(fact stimme_aufruf)" "ja"
is "Skript und Backend kennen dieselben Sprachen" "$(fact stimme_sprachen_py)" "$(fact stimme_sprachen_ts)"
is "eine Stimme je Sprache der Oberfläche (de, en)" "$(fact stimme_sprachen_ts)" "de,en"
is "Skript und Backend meinen dieselben Stimmen" "$(fact stimme_repos_gleich)" "ja"
is "die Namen folgen dem Piper-Schema von speaches (Stimme = dritter Teil, Sprache passt)" "$(fact stimme_schema)" "ja"
is "jede Stimme kommt in fester Fassung" "$(fact stimme_fassung)" "ja"
is "beide Dateien jeder Stimme tragen eine Prüfsumme" "$(fact stimme_pruefsummen)" "ja"
python3 -m py_compile scripts/lib/vorlesen_stimme.py && ok "vorlesen_stimme.py ist syntaktisch in Ordnung" || bad "vorlesen_stimme.py Syntax" "ok" "Fehler"
# The loader itself, with a stubbed model hub (no download): every voice lands under its `morfira/piper-…`
# name with model, config and README; a second run fetches nothing; a wrong checksum fails.
LADER="$(python3 - <<'PY' 2>&1
import hashlib, importlib.util, io, os, sys, tempfile, types
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

tmp = Path(tempfile.mkdtemp())
quelle = tmp / 'quelle'
quelle.mkdir()
geholt = []


def hf_hub_download(repo, datei, revision):
    geholt.append((repo, datei, revision))
    return str(quelle / datei.replace('/', '_'))


sys.modules['huggingface_hub'] = types.SimpleNamespace(hf_hub_download=hf_hub_download)
spec = importlib.util.spec_from_file_location('vorlesen_stimme', 'scripts/lib/vorlesen_stimme.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
for st in mod.STIMMEN:
    for name, (pfad, _h) in list(st['dateien'].items()):
        inhalt = f"{st['ziel']}:{name}".encode()
        (quelle / pfad.replace('/', '_')).write_bytes(inhalt)
        st['dateien'][name] = (pfad, hashlib.sha256(inhalt).hexdigest())
cache = tmp / 'cache'
cache.mkdir()
os.environ['HF_HUB_CACHE'] = str(cache)
repo = lambda st: cache / ('models--' + st['ziel'].replace('/', '--'))
with redirect_stdout(io.StringIO()):
    rc1 = mod.main()
abgelegt = all(
    all((repo(st) / 'snapshots' / st['fassung'] / n).is_file() for n in ('model.onnx', 'config.json', 'README.md'))
    and (repo(st) / 'refs' / 'main').read_text() == st['fassung']
    for st in mod.STIMMEN
)
readmes = [(repo(st) / 'snapshots' / st['fassung'] / 'README.md').read_text() for st in mod.STIMMEN]
readme_ok = all('library_name: onnx' in t and '- speaches' in t and '- piper' in t for t in readmes)
n1 = len(geholt)
with redirect_stdout(io.StringIO()):
    rc2 = mod.main()
n2 = len(geholt) - n1
letzte = mod.STIMMEN[-1]
name = next(iter(letzte['dateien']))
letzte['dateien'][name] = (letzte['dateien'][name][0], '0' * 64)
with redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
    rc3 = mod.main()
print(f"rc1={rc1}")
print(f"abgelegt={'ja' if abgelegt else 'nein'}")
print(f"readme={'ja' if readme_ok else 'nein'}")
print(f"rc2={rc2}")
print(f"nochmal_geholt={n2}")
print(f"rc3={rc3}")
import shutil
shutil.rmtree(tmp, ignore_errors=True)
PY
)"
lader() { grep -oP "^$1=\K.*" <<< "$LADER"; }
is "der Lader legt jede Stimme ab (gestubbter Hub, kein Download)" "$(lader rc1) $(lader abgelegt)" "0 ja"
is "die README trägt, woran speaches eine Piper-Stimme erkennt" "$(lader readme)" "ja"
is "ein zweiter Lauf holt nichts doppelt" "$(lader rc2) $(lader nochmal_geholt)" "0 0"
is "eine falsche Prüfsumme lässt den Lader scheitern" "$(lader rc3)" "1"
if grep -q "env\['TRANSKRIPTION_URL'\]" "$CONFIG" && grep -q "env\['TRANSKRIPTION_MODEL'\]" "$CONFIG"; then
  ok "config.ts liest TRANSKRIPTION_URL und TRANSKRIPTION_MODEL"
else bad "config.ts liest TRANSKRIPTION_URL und TRANSKRIPTION_MODEL" "beide" "nicht gefunden"; fi
# The script fetches the model before it starts the service — the other way round, a service would stand there without a model.
# Printed hints do not count: echo lines, catalog lookups (t enable_diktat.…) and their argument lines.
LADEN="$(grep -n 'run --rm diktat-modell' "$SKRIPT" | grep -vE 'echo|t enable_diktat\.|^[0-9]+:[[:space:]]+"' | head -1 | cut -d: -f1)"
START="$(grep -n ' up -d' "$SKRIPT" | grep -vE 'echo|t enable_diktat\.|^[0-9]+:[[:space:]]+"' | head -1 | cut -d: -f1)"
if [[ -n "$LADEN" && -n "$START" && "$LADEN" -lt "$START" ]]; then ok "enable-diktat.sh lädt das Modell vor dem Start"
else bad "enable-diktat.sh lädt das Modell vor dem Start" "Laden vor up -d" "Laden=$LADEN Start=$START"; fi
bash -n "$SKRIPT" && ok "enable-diktat.sh ist syntaktisch in Ordnung" || bad "enable-diktat.sh Syntax" "ok" "Fehler"

echo ""
echo "== $PASS/$TOTAL bestanden =="
[[ "$PASS" -eq "$TOTAL" ]]
