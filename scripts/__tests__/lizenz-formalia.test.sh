#!/usr/bin/env bash
# Guard: the license information of the repository is complete and consistent.
#
# What relies on it (publication check 2026-12, finding B2/L1–L6):
#   • All NOTICE files name the same rights holder. Before, the root said “the Morfira authors”, in
#     Apps and Core the real name — whoever passes the repo on did not know whom they must name.
#   • Every subproject (morfira-*) carries LICENSE and NOTICE; LICENSE is the same file everywhere.
#     Solver and validation service had none.
#   • Every own manifest names the license (`license` in package.json, pyproject.toml). The old
#     checklist listed this as done, in none of the package.json was it set.
#     Excluded: erklaervideos/ (is not published).
#   • The license rule for dependencies stands in exactly one place (CONTRIBUTING.md); before,
#     CONTRIBUTING.md (“permissive only”) and the license log (“or weak copyleft”) contradicted each other.
#     Checked in the German source CONTRIBUTING.de.md — the English CONTRIBUTING.md is its translation,
#     and scripts/audit/doc-pairs.py keeps it in step.
#   • The logo is the one exception to the Apache License (decided 2026-12-14 before the first public
#     release; once published under Apache-2.0 a file cannot be taken back). Every logo file exists and
#     is named in the root NOTICE, the NOTICE of its subproject states the exception, the SVGs say so in
#     a comment, and both READMEs point to the NOTICE for the logo.
#   Usage: scripts/__tests__/lizenz-formalia.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      $2"; }

echo "== NOTICE und LICENSE =="
inhaber="$(grep -m1 '^Copyright ' NOTICE)"
[[ -n "$inhaber" && "$inhaber" != *authors* ]] \
  && ok "Root-NOTICE nennt einen Rechteinhaber ($inhaber)" \
  || bad "Root-NOTICE nennt einen Rechteinhaber" "gefunden: '${inhaber:-nichts}'"

for teil in morfira-*/; do
  teil="${teil%/}"
  if [[ -f "$teil/LICENSE" ]] && cmp -s LICENSE "$teil/LICENSE"; then
    ok "$teil/LICENSE gleicht der Root-LICENSE"
  else
    bad "$teil/LICENSE gleicht der Root-LICENSE" "fehlt oder weicht ab"
  fi
  if [[ -f "$teil/NOTICE" ]] && [[ "$(grep -m1 '^Copyright ' "$teil/NOTICE")" == "$inhaber" ]]; then
    ok "$teil/NOTICE nennt denselben Rechteinhaber"
  else
    bad "$teil/NOTICE nennt denselben Rechteinhaber" "fehlt oder nennt: $(grep -m1 '^Copyright ' "$teil/NOTICE" 2>/dev/null)"
  fi
done

echo "== Logo =="
LOGOS=(morfira-apps/apps/frontend/public/favicon.svg morfira-apps/apps/frontend/public/icon-192.png
       morfira-apps/apps/frontend/public/icon-512.png morfira-apps/apps/frontend/public/icon-maskable-512.png
       morfira-apps/apps/frontend/public/apple-touch-icon.png morfira-core/frontend/public/favicon.svg)
grep -q '^The Morfira logo is an exception: it is not licensed under the Apache' NOTICE \
  && ok "Root-NOTICE nimmt das Logo von der Apache-Lizenz aus" \
  || bad "Root-NOTICE nimmt das Logo von der Apache-Lizenz aus" "Absatz fehlt"
for f in "${LOGOS[@]}"; do
  name="${f##*/}"
  if [[ -f "$f" ]] && grep -qF "$name" NOTICE; then
    ok "$f liegt vor und steht in der Root-NOTICE"
  else
    bad "$f liegt vor und steht in der Root-NOTICE" "Datei fehlt oder ist nicht genannt"
  fi
done
for teil in morfira-apps morfira-core; do
  grep -q '^The Morfira logo is not licensed under the Apache License' "$teil/NOTICE" \
    && ok "$teil/NOTICE nimmt das Logo aus" || bad "$teil/NOTICE nimmt das Logo aus" "Absatz fehlt"
done
for f in morfira-apps/apps/frontend/public/favicon.svg morfira-core/frontend/public/favicon.svg; do
  head -1 "$f" | grep -q 'Not licensed under the Apache License; terms in NOTICE' \
    && ok "$f sagt es im Kommentar" || bad "$f sagt es im Kommentar" "Kommentar in Zeile 1 fehlt"
done
grep -q 'The logo is not under the Apache License at all; its terms are in \[`NOTICE`\]' README.md \
  && ok "README.md verweist für das Logo auf die NOTICE" || bad "README.md verweist für das Logo auf die NOTICE" "Satz fehlt"
grep -q 'Logo steht gar nicht unter der Apache-Lizenz; seine Bedingungen stehen in der \[`NOTICE`\]' README.de.md \
  && ok "README.de.md verweist für das Logo auf die NOTICE" || bad "README.de.md verweist für das Logo auf die NOTICE" "Satz fehlt"

echo "== Manifeste =="
while IFS= read -r m; do
  [[ "$m" == erklaervideos/* ]] && continue
  lizenz="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("license",""))' "$m")"
  [[ "$lizenz" == "Apache-2.0" ]] && ok "$m" || bad "$m" "license = '${lizenz}', erwartet Apache-2.0"
done < <(git ls-files '*package.json')

while IFS= read -r m; do
  grep -qE '^license = "Apache-2.0"$' "$m" && ok "$m" || bad "$m" "kein license = \"Apache-2.0\""
done < <(git ls-files 'morfira-*/pyproject.toml' 'morfira-*/*/pyproject.toml')

echo "== Eine Lizenzregel =="
grep -q 'die Lizenzregel' CONTRIBUTING.de.md \
  && ok "CONTRIBUTING.de.md führt die Lizenzregel" \
  || bad "CONTRIBUTING.de.md führt die Lizenzregel" "Abschnitt fehlt"
for verweis in morfira-apps/docs/LICENSES.de.md morfira-apps/CLAUDE.md; do
  # The control files do not go into the published state —
  # there CLAUDE.md is missing, and there is nothing to check. Where it stands, it must refer.
  if [[ "$verweis" == */CLAUDE.md && ! -e "$verweis" ]]; then
    ok "$verweis fehlt (veröffentlichter Stand) — nichts zu prüfen"
    continue
  fi
  grep -qE 'CONTRIBUTING(\.de)?\.md' "$verweis" \
    && ok "$verweis verweist auf die Regel, statt sie zu wiederholen" \
    || bad "$verweis verweist auf die Regel" "kein Verweis auf CONTRIBUTING.md"
done

echo
echo "lizenz-formalia: $PASS/$TOTAL"
[[ "$PASS" == "$TOTAL" ]]
