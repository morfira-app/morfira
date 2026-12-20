#!/usr/bin/env bash
# Guard: a successful upgrade cleans up after itself, but only what is replaceable.
#
# On 2026-11-26 the disk of the operations machine filled up (build cache and unnamed images from
# many upgrades), and a build aborted. Since then `upgrade.sh` cleans up afterwards
# (scripts/lib/aufraeumen.sh). Only the wrong thing would be dangerous here: volumes (data), `--all`
# (would take along named images that are just not running, among them the return path `:pre-upgrade`) or
# a cleanup BEFORE the gate, when the return path still needs the old images.
#
# What is checked: (1) the function with a dummy `docker`, (2) the check of the boundary and
# (3) the place in upgrade.sh.
#
#   Usage: scripts/__tests__/aufraeumen.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
# The assertions read the German texts; without an .env the scripts would speak English.
export MORFIRA_LANG=de

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; [[ -n "${2:-}" ]] && echo "      $2"; }

echo "== aufraeumen =="

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cat > "$TMP/docker" <<'EOF'
#!/usr/bin/env bash
echo "$*" >> "$DOCKER_LOG"
case "$1 $2" in
  "image prune")   echo "Deleted Images:"; echo "deleted: sha256:abc"; echo ""; echo "Total reclaimed space: 2.5GB" ;;
  "builder prune") printf 'ID\tRECLAIMABLE\tSIZE\nx\ttrue\t1GB\nTotal:\t7.1GB\n' ;;
  "info -f")       echo "$TMP_WURZEL" ;;
esac
exit "${DOCKER_EXIT:-0}"
EOF
chmod +x "$TMP/docker"

# --- 1) The function ---
(
  # shellcheck disable=SC1091
  . scripts/lib/aufraeumen.sh
  export PATH="$TMP:$PATH" DOCKER_LOG="$TMP/log" TMP_WURZEL="$TMP"
  out="$(suite_nach_upgrade_aufraeumen morfira 6GB)"
  log="$(cat "$TMP/log")"
  grep -qxF "image prune -f --filter dangling=true --filter label=com.docker.compose.project=morfira" <<<"$log" \
    && echo "OK abbilder" || echo "BAD abbilder: $log"
  grep -qxF "image prune -f --filter dangling=true --filter label=app.morfira.release" <<<"$log" \
    && echo "OK geholte" || echo "BAD geholte: $log"
  grep -qxF "builder prune -f --max-used-space 6GB" <<<"$log" && echo "OK cache" || echo "BAD cache: $log"
  if grep -qE 'volume|system|(^| )(-a|--all)( |$)' <<<"$log"; then echo "BAD verboten: $log"; else echo "OK verboten"; fi
  [[ "$out" == *"2.5GB"* && "$out" == *"7.1GB"* && "$out" == *"Frei auf der Docker-Platte"* ]] \
    && echo "OK meldung" || echo "BAD meldung: $out"

  : > "$TMP/log"
  set -e
  out="$(DOCKER_EXIT=1 suite_nach_upgrade_aufraeumen morfira 6GB)"
  [[ "$out" == *"⚠ Namenlose"* && "$out" == *"⚠ Build-Cache"* ]] && echo "OK fehlschlag" || echo "BAD fehlschlag: $out"

  : > "$TMP/log"
  out="$(suite_nach_upgrade_aufraeumen "" 6GB)"
  [[ ! -s "$TMP/log" && "$out" == *"⚠"* ]] && echo "OK ohne-projekt" || echo "BAD ohne-projekt: $(cat "$TMP/log")"

  out="$(suite_sprache_setzen en; suite_nach_upgrade_aufraeumen morfira 6GB)"
  [[ "$out" == *"Free on the Docker disk"* ]] && echo "OK english" || echo "BAD english: $out"
) > "$TMP/ergebnis" 2>&1
grep -q "^OK english" "$TMP/ergebnis" && ok "an English instance gets the cleanup report in English" \
  || bad "cleanup report not in English" "$(grep english "$TMP/ergebnis")"
grep -q "^OK abbilder" "$TMP/ergebnis" && ok "entfernt nur namenlose Abbilder des eigenen Projekts" \
  || bad "Abbild-Aufruf falsch" "$(grep abbilder "$TMP/ergebnis")"
grep -q "^OK geholte" "$TMP/ergebnis" && ok "entfernt namenlose geholte Abbilder früherer Versionen (Etikett des Release)" \
  || bad "Aufruf für geholte Abbilder falsch" "$(grep geholte "$TMP/ergebnis")"
grep -q "^OK cache" "$TMP/ergebnis" && ok "kürzt den Build-Cache auf die Grenze, statt ihn zu leeren" \
  || bad "Cache-Aufruf falsch" "$(grep cache "$TMP/ergebnis")"
grep -q "^OK verboten" "$TMP/ergebnis" && ok "rührt weder Volumes an noch ruft es system prune oder --all" \
  || bad "verbotener Aufruf" "$(grep verboten "$TMP/ergebnis")"
grep -q "^OK meldung" "$TMP/ergebnis" && ok "nennt die freigegebenen Mengen und den freien Platz" \
  || bad "Meldung unvollständig" "$(grep meldung "$TMP/ergebnis")"
grep -q "^OK fehlschlag" "$TMP/ergebnis" && ok "ein Fehlschlag warnt und bricht unter set -e nicht ab" \
  || bad "Fehlschlag bricht ab oder warnt nicht" "$(cat "$TMP/ergebnis")"
grep -q "^OK ohne-projekt" "$TMP/ergebnis" && ok "ohne Projektnamen räumt es nichts (kein Filter = alle Projekte)" \
  || bad "räumt ohne Projektnamen" "$(grep ohne-projekt "$TMP/ergebnis")"

# --- 2) The boundary ---
(
  # shellcheck disable=SC1091
  . scripts/lib/aufraeumen.sh
  for w in 6GB 500MB 1.5GB 0.5GB 10gb "$SUITE_CACHE_MAX_VORGABE"; do
    suite_cache_max_gueltig "$w" || echo "BAD abgelehnt: $w"
  done
  for w in "" 0 0GB 0.0GB 6 6G GB -1GB '6GB; rm -rf /' '$(id)GB'; do
    suite_cache_max_gueltig "$w" && echo "BAD angenommen: $w"
  done
  echo "FERTIG"
) > "$TMP/grenze" 2>&1
if grep -q "^BAD" "$TMP/grenze" || ! grep -q "^FERTIG" "$TMP/grenze"; then
  bad "UPGRADE_CACHE_MAX wird falsch geprüft" "$(grep BAD "$TMP/grenze")"
else
  ok "UPGRADE_CACHE_MAX nimmt Größen mit Einheit an, lehnt 0, nackte Zahlen und Shell-Text ab"
fi

# --- 3) The place in upgrade.sh ---
F=scripts/upgrade.sh
code="$(grep -n '' "$F" | grep -vE '^[0-9]+:\s*#')" # with line numbers, without comment lines
zeile() { grep -E "$1" <<<"$code" | head -1 | cut -d: -f1; }
aufruf="$(zeile 'suite_nach_upgrade_aufraeumen ')"
gate="$(zeile 'post-upgrade-smoke\.sh')"
fertig="$(zeile 't upgrade\.fertig ')"
rueckweg="$(zeile 't upgrade\.auto_rollback')"
pruefung="$(zeile 'suite_cache_max_gueltig')"
backup="$(zeile 'scripts/backup\.sh')"
if [[ -n "$aufruf" && -n "$gate" && -n "$fertig" && -n "$rueckweg" ]] \
   && (( gate < aufruf && aufruf < fertig && aufruf < rueckweg )); then
  ok "upgrade.sh räumt erst nach bestandenem Gate auf, nie auf dem Rückweg"
else
  bad "upgrade.sh räumt an der falschen Stelle auf" "Aufruf $aufruf, Gate $gate, fertig $fertig, Rückweg $rueckweg"
fi
if (( $(grep -c 'suite_nach_upgrade_aufraeumen ' <<<"$code") == 1 )); then
  ok "upgrade.sh ruft das Aufräumen genau einmal auf"
else
  bad "upgrade.sh ruft das Aufräumen mehrfach oder gar nicht auf"
fi
if [[ -n "$pruefung" && -n "$backup" ]] && (( pruefung < backup )); then
  ok "upgrade.sh prüft UPGRADE_CACHE_MAX vor dem Backup"
else
  bad "UPGRADE_CACHE_MAX wird nicht vor dem Backup geprüft" "Prüfung $pruefung, Backup $backup"
fi
grep -qE -- '--no-prune\) NO_PRUNE=true' "$F" && ok "--no-prune lässt das Aufräumen aus" || bad "--no-prune fehlt"
if grep -nE '\b(volume|system) prune\b|prune .*(-a|--all)\b' scripts/*.sh scripts/lib/*.sh | grep -vE ':\s*#' >/dev/null; then
  bad "ein Betriebsskript ruft volume/system prune oder prune --all auf" \
    "$(grep -nE '\b(volume|system) prune\b|prune .*(-a|--all)\b' scripts/*.sh scripts/lib/*.sh | grep -vE ':\s*#')"
else
  ok "kein Betriebsskript ruft volume/system prune oder prune --all auf"
fi

echo ""
echo "$PASS/$TOTAL bestanden"
[[ "$PASS" == "$TOTAL" ]]
