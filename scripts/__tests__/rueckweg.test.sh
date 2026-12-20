#!/usr/bin/env bash
# Guard: return path to the host (Apps ADR 0519).
#
# Promised: every run first writes a heartbeat; a job is picked up and deleted in the process
# (runs at most once); only jobs of the fixed list run — a job file with another name is
# not even read; the content of the file is never executed; restart starts exactly the running
# containers of the own Compose project and reports success only when all are healthy, otherwise the
# failure; without apps-backend nothing happens. Checked with a docker dummy.
#
#   Usage: scripts/__tests__/rueckweg.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
QUELLE="$(pwd)"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; [[ -n "${2:-}" ]] && echo "      $2"; }

echo "== rueckweg =="

TMP="$(mktemp -d)"; trap 'rm -rf -- "${TMP:?}"' EXIT
mkdir -p "$TMP/bin" "$TMP/suite/scripts/lib" "$TMP/vol/auftraege" "$TMP/vol/meldungen"
cp "$QUELLE/scripts/rueckweg.sh" "$TMP/suite/scripts/"
cp "$QUELLE/scripts/lib/host-meldung.sh" "$QUELLE/scripts/lib/texte.sh" "$TMP/suite/scripts/lib/"
cp -r "$QUELLE/scripts/lib/texte" "$TMP/suite/scripts/lib/"
A="$TMP/vol/auftraege"
M="$TMP/vol/meldungen"

# The dummy runs `docker exec … sh -c SCRIPT` locally — with BACKUP_DIR on the test volume —,
# logs every call and simulates project, containers and health.
cat > "$TMP/bin/docker" <<'ATTRAPPE'
#!/usr/bin/env bash
echo "$*" >> "$PROTOKOLL"
case "$1" in
  ps)
    if [[ "$*" == *service=apps-backend* ]]; then printf '%s' "${APPS_KANDIDAT:-}"
    elif [[ "$*" == *project=morfira* ]]; then printf 'c1\nc2\n'
    fi ;;
  exec)
    shift; [[ "$1" == "-i" ]] && shift; shift   # -i and container
    [[ "$1" == sh && "$2" == -c ]] && BACKUP_DIR="$VOLUME" sh -c "$3" ;;
  inspect)
    if [[ "$*" == *compose.project* ]]; then echo morfira
    else echo "${GESUNDHEIT:-healthy}"; fi ;;
  restart) [[ -n "${RESTART_SCHEITERT:-}" ]] && exit 1 ;;
esac
exit 0
ATTRAPPE
chmod +x "$TMP/bin/docker"

# The copy has no .env, so the script would speak English; the assertions read the German texts.
lauf() {
  : > "$TMP/protokoll"
  env MORFIRA_LANG=de PATH="$TMP/bin:$PATH" PROTOKOLL="$TMP/protokoll" VOLUME="$TMP/vol" \
    APPS_KANDIDAT=morfira-apps-backend-1 NEUSTART_WARTEN_S=2 PAUSE_S=1 "$@" \
    "$TMP/suite/scripts/rueckweg.sh" > "$TMP/out" 2>&1
}
feld() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2]))" "$1" "$2" 2>/dev/null; }

# 1. Without a job: only the heartbeat.
lauf
if [[ "$(feld "$M/rueckweg.json" 'd["ok"], d["job"]')" == "(True, 'rueckweg')" ]]; then
  ok "jeder Lauf schreibt ein Lebenszeichen"
else bad "Lebenszeichen fehlt" "$(cat "$TMP/out")"; fi
if grep -q '^restart' "$TMP/protokoll"; then bad "ohne Auftrag wurde neu gestartet"; else ok "ohne Auftrag kein Neustart"; fi

# 2. Job neustart: picked up, deleted, exactly the containers of the project, result with identifier.
echo '{"format":"morfiraAuftrag:1","kennung":"0b5e2c1a-1111-4222-8333-944445555666","job":"neustart"}' > "$A/neustart.json"
lauf
if [[ ! -e "$A/neustart.json" ]]; then ok "der Auftrag ist nach dem Abholen gelöscht"; else bad "Auftrag liegt noch da"; fi
if grep -q '^restart c1 c2$' "$TMP/protokoll"; then ok "Neustart genau der laufenden Container des Projekts"
else bad "falscher Neustart" "$(grep restart "$TMP/protokoll")"; fi
if [[ "$(feld "$M/auftrag-neustart.json" 'd["ok"], d["werte"]["kennung"]')" == "(True, '0b5e2c1a-1111-4222-8333-944445555666')" ]]; then
  ok "Ergebnis gemeldet mit der Kennung des Auftrags"
else bad "Ergebnis fehlt oder falsch" "$(cat "$M/auftrag-neustart.json" 2>/dev/null)"; fi

# 3. A second run without a new job does not start again.
lauf
if grep -q '^restart' "$TMP/protokoll"; then bad "Auftrag lief zweimal"; else ok "ein Auftrag läuft höchstens einmal"; fi

# 4. Unknown job: is not read, not deleted, nothing runs; content never executed.
echo '{"job":"update"}' > "$A/update.json"
printf '{"kennung":"$(touch %s/AUSGEFUEHRT)"}' "$TMP" > "$A/neustart.json"
lauf
if [[ -e "$A/update.json" ]] && ! grep -q 'update.json' "$TMP/protokoll"; then
  ok "eine Auftragsdatei außerhalb der festen Liste wird nicht angefasst"
else bad "unbekannter Job wurde angefasst" "$(cat "$TMP/protokoll")"; fi
if [[ ! -e "$TMP/AUSGEFUEHRT" ]]; then ok "Inhalt einer Auftragsdatei wird nie ausgeführt"; else bad "Dateiinhalt wurde ausgeführt"; fi
if [[ "$(feld "$M/auftrag-neustart.json" 'd["werte"]["kennung"]')" == "" ]]; then
  ok "eine Kennung, die keine ist, wird verworfen"
else bad "fremde Kennung übernommen" "$(cat "$M/auftrag-neustart.json")"; fi

# 5. If a container stays unhealthy, the job reports the failure.
echo '{"kennung":"abc"}' > "$A/neustart.json"
lauf GESUNDHEIT=unhealthy
if [[ "$(feld "$M/auftrag-neustart.json" 'd["ok"]')" == "False" ]] && grep -q 'nicht gesund' "$M/auftrag-neustart.json"; then
  ok "ungesund nach der Frist → Fehlschlag mit Grund"
else bad "Fehlschlag nicht gemeldet" "$(cat "$M/auftrag-neustart.json")"; fi

# 6. docker restart fails → failure.
echo '{"kennung":"abc"}' > "$A/neustart.json"
lauf RESTART_SCHEITERT=1
if grep -q 'docker restart scheiterte' "$M/auftrag-neustart.json"; then ok "gescheiterter Neustart wird gemeldet"
else bad "Fehler des Neustarts fehlt" "$(cat "$M/auftrag-neustart.json")"; fi

# 7. Without apps-backend: nothing written, exit 0.
mv "$M/rueckweg.json" "$TMP/alt.json"
lauf APPS_KANDIDAT=
if [[ ! -e "$M/rueckweg.json" ]] && grep -q 'kein apps-backend' "$TMP/out"; then ok "ohne apps-backend passiert nichts"
else bad "ohne apps-backend wurde geschrieben"; fi

# 8. An English instance gets the job result in English.
echo '{"kennung":"abc"}' > "$A/neustart.json"
lauf RESTART_SCHEITERT=1 MORFIRA_LANG=en
if grep -q 'docker restart failed' "$M/auftrag-neustart.json"; then ok "the job result speaks the language of the instance"
else bad "job result not in English" "$(cat "$M/auftrag-neustart.json")"; fi

echo "== $PASS/$TOTAL bestanden =="
[[ "$PASS" -eq "$TOTAL" ]]
