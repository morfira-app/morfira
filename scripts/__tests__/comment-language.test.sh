#!/usr/bin/env bash
# Guard for scripts/audit/comment-language.py — the ratchet on German code comments.
#
# Checked on a small throwaway git repo: an unchanged tree is green; a new German comment is red
# (also in a new file); fewer German comments than the baseline is red until the baseline is
# updated; English comments, German strings, URLs and regex literals do not count; a quoted German
# term inside an English comment does not count; a baseline entry for a missing file is ignored.
# Finally the real baseline must match the real tree.
#
#   Usage: scripts/__tests__/comment-language.test.sh   (needs python3 and git)
set -uo pipefail
cd "$(dirname "$0")/../.."
SCRIPT="$PWD/scripts/audit/comment-language.py"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      expected: $2"; echo "      got: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git -C "$T" init -q
mkdir -p "$T/src" "$T/scripts/audit"

cat > "$T/src/a.ts" <<'EOF'
// Das ist ein deutscher Kommentar, der nicht übersetzt ist.
const url = 'https://example.com/pfad'; // English trailing comment for the url
const msg = "Für den Nutzer: das ist kein Kommentar";
const re = /\/\/ keine Kommentare hier/g;
/** Returns the value of the field, or null when it is not set. */
export const x = 1;
EOF
cat > "$T/src/b.py" <<'EOF'
"""Modul für die Auswertung der Daten, die der Nutzer eingibt."""

# English: the value „Festschreiben“ is a German term and stays quoted.
X = "Das ist ein String und kein Kommentar"
EOF
git -C "$T" add -A
run() { python3 "$SCRIPT" --root "$T" "$@"; }

echo "== Baseline =="
out="$(run --update)"; rc=$?
is "update writes a baseline"                        "$rc" "0"
base="$(cat "$T/scripts/audit/comment-language-baseline.json")"
grep -q '"src/a.ts": 1' <<<"$base" && ok "a.ts: exactly the German line counts (no string, URL, regex)" \
  || bad "a.ts counted once" '"src/a.ts": 1' "$base"
grep -q '"src/b.py": 1' <<<"$base" && ok "b.py: German docstring counts, quoted term and string do not" \
  || bad "b.py counted once" '"src/b.py": 1' "$base"
out="$(run)"; rc=$?
is "unchanged tree ⇒ green"                          "$rc" "0"

echo "== Ratchet =="
printf '// Noch ein Kommentar auf Deutsch, der neu hinzukommt.\n' >> "$T/src/a.ts"
out="$(run)"; rc=$?
is "new German comment ⇒ red"                        "$rc" "1"
grep -q 'src/a.ts: 1 → 2' <<<"$out" && ok "… file and counts named" || bad "file named" "src/a.ts: 1 → 2" "$out"
printf '// Another comment, written in English as the rule asks.\n' > "$T/src/c.ts"
git -C "$T" add -A
sed -i '$d' "$T/src/a.ts"
out="$(run)"; rc=$?
is "new file with English comment ⇒ green"           "$rc" "0"
printf '// Eine neue Datei mit einem deutschen Kommentar.\n' > "$T/src/d.ts"
git -C "$T" add -A
out="$(run)"; rc=$?
is "new file with German comment ⇒ red"              "$rc" "1"
git -C "$T" rm -q -f "$T/src/d.ts"

echo "== Stale baseline =="
sed -i '1s/.*/\/\/ This comment has been translated to English./' "$T/src/a.ts"
out="$(run)"; rc=$?
is "translated comment, baseline unchanged ⇒ red"    "$rc" "1"
grep -q 'baseline is stale' <<<"$out" && ok "… asks to update the baseline" || bad "stale named" "baseline is stale" "$out"
run --update >/dev/null
out="$(run)"; rc=$?
is "after --update ⇒ green"                          "$rc" "0"
rm "$T/src/b.py"
out="$(run)"; rc=$?
is "baseline entry for a missing file is ignored"    "$rc" "0"

echo "== Real tree =="
out="$(python3 "$SCRIPT")"; rc=$?
is "real baseline matches the real tree"             "$rc" "0"
(( rc == 0 )) || echo "$out" | tail -20

echo
echo "comment-language: $PASS/$TOTAL"
(( PASS == TOTAL ))
