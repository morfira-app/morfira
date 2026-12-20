#!/usr/bin/env bash
# Guard for scripts/aufbewahrung-aufheben.sh (Apps ADR 0320).
#
# The script is the only way to lift the lock (Festschreiben) and retention duty of an app — it must
# reject everything that does not fit before any database connection: no reason, a too short reason, an abbreviation
# or table name that could end up in SQL. And the values must never be inserted into the SQL text,
# but travel as psql variables. The function itself is checked by festschreiben-pg.test.ts.
#
#   Usage: scripts/__tests__/aufbewahrung-aufheben.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }

SKRIPT="scripts/aufbewahrung-aufheben.sh"
echo "== aufbewahrung-aufheben =="
[[ -x "$SKRIPT" ]] && ok "ausführbar" || bad "ausführbar" "chmod +x" "nicht ausführbar"
bash -n "$SKRIPT" && ok "Syntax" || bad "Syntax" "bash -n ohne Fehler" "Fehler"

# Reject before an .env is read or a container is asked: in an empty directory.
LEER="$(mktemp -d)"
trap 'rm -rf "$LEER"' EXIT
mkdir -p "$LEER/scripts"
cp "$SKRIPT" "$LEER/scripts/"
# The texts live in the catalog (scripts/lib/texte.sh); without an .env the script would speak English.
cp -r scripts/lib "$LEER/scripts/"
lehnt_ab() {
  local name="$1" muster="$2"; shift 2
  local out rc
  out="$(cd "$LEER" && MORFIRA_LANG="${SPRACHE:-de}" bash scripts/aufbewahrung-aufheben.sh "$@" 2>&1 </dev/null)"; rc=$?
  if [[ $rc -ne 0 && "$out" == *"$muster"* ]]; then ok "$name"; else bad "$name" "Abbruch mit „$muster“" "rc=$rc: $out"; fi
}
lehnt_ab "ohne Argumente: Aufruf zeigen" "Aufruf: scripts/aufbewahrung-aufheben.sh"
lehnt_ab "ohne Grund" "--grund" demo
lehnt_ab "Grund unter 10 Zeichen" "--grund" demo --grund "weg"
lehnt_ab "Kürzel mit SQL" "Kein gültiges App-Kürzel" "demo'; DROP TABLE x;--" --grund "Demo-App wird entfernt"
lehnt_ab "Tabellenname mit SQL" "Kein gültiger Tabellenname" demo --tabelle 'a"b' --grund "Demo-App wird entfernt"
lehnt_ab "unbekannte Option" "Aufruf: scripts/aufbewahrung-aufheben.sh" demo --grund "Demo-App wird entfernt" --alles
lehnt_ab "gültig, aber ohne .env: kein Zugriff" ".env fehlt" demo --grund "Demo-App wird entfernt"
SPRACHE=en lehnt_ab "English: usage" "Usage: scripts/aufbewahrung-aufheben.sh"
SPRACHE=en lehnt_ab "English: slug with SQL" "Not a valid app slug" "demo'; DROP TABLE x;--" --grund "Demo-App wird entfernt"

# Values only as psql variables (:'name'), never via the shell into the SQL text.
if grep -nE "SELECT[^\"]*\\\$(slug|grund|tabelle)" "$SKRIPT" >/dev/null; then
  bad "keine Shell-Werte im SQL" "nur :'slug' / :'grund' / :'tabelle'" "$(grep -nE "SELECT[^\"]*\\\$(slug|grund|tabelle)" "$SKRIPT")"
else
  ok "keine Shell-Werte im SQL"
fi
grep -q -- "-v grund=\"\$grund\"" "$SKRIPT" && ok "Grund reist als psql-Variable" || bad "Grund als Variable" "-v grund=" "fehlt"
grep -q 'read -r -p "$(t aufbewahrung_aufheben.rueckfrage' "$SKRIPT" && ok "fragt vor dem Ändern nach" || bad "Rückfrage" "read -p …" "fehlt"

echo "== $PASS/$TOTAL =="
[[ $PASS -eq $TOTAL ]]
