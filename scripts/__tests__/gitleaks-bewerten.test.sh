#!/usr/bin/env bash
# Guard for scripts/audit/gitleaks-bewerten.py — the evaluation of the secret scan in the CI.
#
# Checked on small gitleaks reports: known dummies are green, a new finding is red (also
# another one in an already known file), an outdated entry is red, an entry for a
# file that does not exist in the tree (the published state leaves out files) is not. A broken
# report or a broken list must never pass as “no findings”.
#
#   Usage: scripts/__tests__/gitleaks-bewerten.test.sh   (braucht python3)
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/baum/tests" "$T/baum/lib"
touch "$T/baum/tests/a.test.ts" "$T/baum/tests/b.test.ts" "$T/baum/lib/c.ts"

fund() { printf '{"RuleID":"%s","File":"/src/%s","StartLine":%s,"Match":"REDACTED"}' "$1" "$2" "$3"; }
bericht() { local IFS=,; printf '[%s]' "$*" > "$T/bericht.json"; }
lauf() { python3 scripts/audit/gitleaks-bewerten.py "$T/bericht.json" "$T/bekannt.txt" "$T/baum"; }

printf '# Kommentar\n\ngeneric-api-key\ttests/a.test.ts\ngeneric-api-key\ttests/a.test.ts\nprivate-key\ttests/b.test.ts\n' \
  > "$T/bekannt.txt"

echo "== Bekannte Attrappen =="
bericht "$(fund generic-api-key tests/a.test.ts 3)" "$(fund generic-api-key tests/a.test.ts 9)" \
        "$(fund private-key tests/b.test.ts 1)"
out="$(lauf)"; rc=$?
is "nur bekannte Funde ⇒ grün"                       "$rc" "0"
grep -q '3 Funde, davon 3 bekannte' <<<"$out" && ok "Zählung genannt" \
  || bad "Zählung genannt" "3 Funde, davon 3 bekannte" "$(head -1 <<<"$out")"

echo "== Neue Funde =="
bericht "$(fund generic-api-key tests/a.test.ts 3)" "$(fund generic-api-key tests/a.test.ts 9)" \
        "$(fund private-key tests/b.test.ts 1)" "$(fund generic-api-key lib/c.ts 7)"
out="$(lauf)"; rc=$?
is "Fund in unbekannter Datei ⇒ rot"                 "$rc" "1"
grep -q '✗ neu: generic-api-key in lib/c.ts .*Zeilen 7' <<<"$out" && ok "… mit Datei und Zeile genannt" \
  || bad "neuer Fund genannt" "✗ neu: generic-api-key in lib/c.ts … Zeilen 7" "$out"
bericht "$(fund generic-api-key tests/a.test.ts 3)" "$(fund generic-api-key tests/a.test.ts 9)" \
        "$(fund generic-api-key tests/a.test.ts 12)" "$(fund private-key tests/b.test.ts 1)"
out="$(lauf)"; rc=$?
is "weiterer Fund in bekannter Datei ⇒ rot"          "$rc" "1"
bericht "$(fund generic-api-key tests/a.test.ts 3)" "$(fund generic-api-key tests/a.test.ts 9)" \
        "$(fund aws-access-token tests/b.test.ts 1)" "$(fund private-key tests/b.test.ts 1)"
out="$(lauf)"; rc=$?
is "andere Regel in bekannter Datei ⇒ rot"           "$rc" "1"

echo "== Veraltete Einträge =="
bericht "$(fund generic-api-key tests/a.test.ts 3)" "$(fund private-key tests/b.test.ts 1)"
out="$(lauf)"; rc=$?
is "Attrappe entfernt, Eintrag geblieben ⇒ rot"      "$rc" "1"
grep -q '✗ veraltet: generic-api-key in tests/a.test.ts' <<<"$out" && ok "… veralteter Eintrag genannt" \
  || bad "veralteter Eintrag genannt" "✗ veraltet: generic-api-key in tests/a.test.ts" "$out"
rm "$T/baum/tests/a.test.ts"
bericht "$(fund private-key tests/b.test.ts 1)"
out="$(lauf)"; rc=$?
is "Datei fehlt im Baum (Export) ⇒ grün"             "$rc" "0"

echo "== Eingabe =="
bericht
out="$(lauf)"; rc=$?
is "leerer Bericht, Datei b fehlt im Fund ⇒ rot"     "$rc" "1"
printf 'kein json' > "$T/bericht.json"
lauf >/dev/null 2>&1; is "kaputter Bericht ⇒ rot"     "$?" "1"
: > "$T/bericht.json"
lauf >/dev/null 2>&1; is "leere Berichtsdatei ⇒ rot"  "$?" "1"
bericht "$(fund private-key tests/b.test.ts 1)"
printf 'private-key tests/b.test.ts\n' > "$T/bekannt.txt"
lauf >/dev/null 2>&1; is "Liste ohne Tab ⇒ Abbruch"   "$?" "1"

echo "== Liste im Repo =="
grep -vE '^(#|$)' scripts/audit/gitleaks-bekannt.txt | grep -vqP '^[a-z0-9-]+\t[^\t]+$' \
  && bad "jede Zeile „Regel<TAB>Datei“" "keine Abweichung" "$(grep -vE '^(#|$)' scripts/audit/gitleaks-bekannt.txt | grep -vP '^[a-z0-9-]+\t[^\t]+$')" \
  || ok "jede Zeile „Regel<TAB>Datei“"
# A mistyped path would count for the evaluation as “file missing in the tree” and never be noticed. Only
# what the published state leaves out may be missing: the CLAUDE.md of the subprojects.
fehlt=""
while IFS=$'\t' read -r _ datei; do
  [[ -f "$datei" || "$datei" =~ (^|/)CLAUDE\.md$ ]] || fehlt+="$datei "
done < <(grep -vE '^(#|$)' scripts/audit/gitleaks-bekannt.txt)
is "jede genannte Datei gibt es"                     "$fehlt" ""

echo
echo "gitleaks-bewerten: $PASS/$TOTAL"
(( PASS == TOTAL ))
