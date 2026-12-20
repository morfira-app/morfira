#!/usr/bin/env bash
# Guard for scripts/audit/planning-refs.py — published files carry no references to internal planning.
#
# Checked on a small throwaway git repo: a clean tree is green; a mention of the planning repository, a
# planning file name, a concept named in quotes and one named or labelled without quotes are red, each
# with file and line; the word "concept" in its plain sense stays allowed; internal files
# named before the marker line of the scope file may keep their references, files after it may not;
# bare identifiers such as "spike V3" and ADR numbers stay allowed. Last, the real tree is green.
#
#   Usage: scripts/__tests__/planning-refs.test.sh   (needs python3 and git)
set -uo pipefail
cd "$(dirname "$0")/../.."
SCRIPT="$PWD/scripts/audit/planning-refs.py"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      expected: $2"; echo "      got: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }
says() { grep -qF -- "$2" <<<"$out" && ok "… $1" || bad "$1" "$2" "$out"; }

# The phrases are put together here so that this file does not trip the guard on the real tree.
Q='“'; REPO="planning"" repo"; DATEI="Konzept""-Beispiel.md"; KONZEPT="concept ${Q}Beispiel”"

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git -C "$T" init -q
mkdir -p "$T/docs/adr" "$T/scripts/audit" "$T/src" "$T/.github"
cat > "$T/scripts/audit/doc-pairs-scope.txt" <<'SCOPE'
# internal
CLAUDE.md
docs/adr/*
# Published, but not as a pair:
.github/*
SCOPE
printf '// ADR 0469: only the instance creates AI connections (spike V3 measured it).\n' > "$T/src/a.ts"
printf -- '-- Core ADR-050, finding B6; the deletion concept (ADR 0045), a second concept of flow.\n' > "$T/src/b.sql"
git -C "$T" add -A
run() { out="$(python3 "$SCRIPT" --root "$T" 2>&1)"; rc=$?; }

echo "== clean tree =="
run; is "green with ADR numbers and bare identifiers" "$rc" 0
says "counts the published files (the scope file is one of them)" "3 published files, 0 references"

echo "== references in published files =="
printf '# see the %s for details\n' "$REPO" > "$T/src/c.py"
printf '/* background: %s */\n' "$DATEI" > "$T/src/d.css"
printf '// (ADR 0001, %s E3)\n' "$KONZEPT" > "$T/src/e.ts"
git -C "$T" add -A
run; is "red" "$rc" 1
says "planning repository with file and line" "src/c.py:1: planning repository"
says "planning document" "src/d.css:1: planning document"
says "named concept" "src/e.ts:1: named concept"
says "counts all three" "3 references to planning documents"
git -C "$T" rm -q -f src/c.py src/d.css src/e.ts

echo "== concepts named without quotes =="
K="Kon""zept"; C="con""cept"
printf '// (%s Workflow-Aufgaben, phase 3; ADR 0416)\n' "$C" > "$T/src/f.ts"
printf '# (%s B6)\n' "$K" > "$T/src/g.py"
printf '// finding B6 of the admin assistant %s\n' "$C" > "$T/src/h.ts"
printf 'Spike V2 des %ss\n' "$K" > "$T/src/i.md"
git -C "$T" add -A
run; is "red" "$rc" 1
says "a name after the word" "src/f.ts:1: concept by name or label"
says "a label after the word" "src/g.py:1: concept by name or label"
says "a label before the word" "src/h.ts:1: concept by name or label"
says "German genitive" "src/i.md:1: concept by name or label"
says "counts all four" "4 references to planning documents"
git -C "$T" rm -q -f src/f.ts src/g.py src/h.ts src/i.md

echo "== market comparisons by name =="
printf '// (ADR 0309, spike V3 in the Mendix %s)\n' "comparison" > "$T/src/j.ts"
printf -- '-- siehe PowerApps-%s\n' "Vergleich" > "$T/src/k.sql"
printf '// low-code tools such as Mendix and Power Apps\n' > "$T/src/l.ts"
git -C "$T" add -A
run; is "red" "$rc" 1
says "English" "src/j.ts:1: comparison document"
says "German" "src/k.sql:1: comparison document"
says "naming the products alone stays allowed" "2 references to planning documents"
git -C "$T" rm -q -f src/j.ts src/k.sql src/l.ts

echo "== internal and published-but-unpaired files =="
printf 'Background: %s, %s.\n' "$DATEI" "$REPO" > "$T/CLAUDE.md"
printf 'Spike: %s\n' "$KONZEPT" > "$T/docs/adr/0001-x.md"
git -C "$T" add -A
run; is "internal files may keep their references" "$rc" 0
printf 'name: %s\n' "$REPO" > "$T/.github/vorlage.yml"
git -C "$T" add -A
run; is "a file after the marker line counts as published" "$rc" 1
says "and is named" ".github/vorlage.yml:1: planning repository"
git -C "$T" rm -q -f .github/vorlage.yml

echo "== the real tree =="
out="$(python3 "$SCRIPT" 2>&1)"; rc=$?
is "no references in the published files of this repository" "$rc" 0
[[ $rc -eq 0 ]] || echo "$out" | head -20

echo "planning-refs: $PASS/$TOTAL"
[[ $PASS -eq $TOTAL ]]
