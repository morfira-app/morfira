#!/usr/bin/env bash
# Guard for scripts/audit/old-name.py — the old product name appears only where the allowed list says.
#
# Checked on a small throwaway git repo: a clean tree is green; an unlisted mention is red with file and
# line, whatever the spelling; a listed file passes only for lines its pattern matches; an entry whose
# file no longer names the old name is red as stale; internal files may keep it. Last, the real tree.
#
#   Usage: scripts/__tests__/old-name.test.sh   (needs python3 and git)
set -uo pipefail
cd "$(dirname "$0")/../.."
REPO="$PWD"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      expected: $2"; echo "      got: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }
says() { grep -qF -- "$2" <<<"$out" && ok "… $1" || bad "$1" "$2" "$out"; }

# Assembled so that this file does not name it in one piece.
A="auta""rki"; AK="auta""rKI"

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git -C "$T" init -q
mkdir -p "$T/scripts/audit" "$T/db" "$T/src" "$T/docs/adr"
cp "$REPO/scripts/audit/old-name.py" "$REPO/scripts/audit/planning-refs.py" "$T/scripts/audit/"
printf 'CLAUDE.md\ndocs/adr/*\n# Published, but not as a pair:\n' > "$T/scripts/audit/doc-pairs-scope.txt"
printf '# list\n' > "$T/scripts/audit/old-name-allowed.txt"
printf 'const name = "morfira";\n' > "$T/src/a.ts"
git -C "$T" add -A
run() { out="$(cd "$T" && python3 scripts/audit/old-name.py 2>&1)"; rc=$?; }

echo "== clean tree =="
run; is "green" "$rc" 0
says "counts" "0 unlisted mentions"

echo "== unlisted mentions =="
printf '// from %s times\n' "$AK" > "$T/src/b.ts"
printf -- "-- SET %s.user\n" "$A" > "$T/db/001_x.sql"
git -C "$T" add -A
run; is "red" "$rc" 1
says "brand spelling with file and line" "src/b.ts:1:"
says "lower case" "db/001_x.sql:1:"

echo "== listed files =="
printf 'db/001_x.sql\t.\tmigration from before the renaming\nsrc/b.ts\tnever matches\twrong pattern\n' \
  > "$T/scripts/audit/old-name-allowed.txt"
git -C "$T" add -A
run; is "a pattern that does not match the line stays red" "$rc" 1
says "… and names the line" "src/b.ts:1:"
git -C "$T" rm -q -f src/b.ts
printf 'db/001_x.sql\t.\tmigration from before the renaming\n' > "$T/scripts/audit/old-name-allowed.txt"
git -C "$T" add -A
run; is "a listed file passes" "$rc" 0

echo "== stale entries and internal files =="
printf 'db/001_x.sql\t.\tmigration\nsrc/a.ts\t.\tno longer names it\n' > "$T/scripts/audit/old-name-allowed.txt"
git -C "$T" add -A
run; is "red" "$rc" 1
says "stale entry named" "stale entry, the file no longer names the old name: src/a.ts"
printf 'db/001_x.sql\t.\tmigration\n' > "$T/scripts/audit/old-name-allowed.txt"
printf 'Projekt %s-suite\n' "$A" > "$T/CLAUDE.md"
printf 'Damals %s\n' "$AK" > "$T/docs/adr/0001-x.md"
git -C "$T" add -A
run; is "internal files may keep it" "$rc" 0

echo "== the real tree =="
out="$(python3 scripts/audit/old-name.py 2>&1)"; rc=$?
is "no unlisted mention and no stale entry in this repository" "$rc" 0
[[ $rc -eq 0 ]] || echo "$out" | head -20

echo "old-name: $PASS/$TOTAL"
[[ $PASS -eq $TOTAL ]]
