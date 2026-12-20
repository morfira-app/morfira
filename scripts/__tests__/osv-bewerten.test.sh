#!/usr/bin/env bash
# Guard for scripts/audit/osv-bewerten.py — the evaluation of the weekly audit.
#
# Checked on small lockfiles per ecosystem (pnpm, npm, uv): runtime and development are
# kept apart (only runtime turns red), an exception covers exactly its identifiers (a new report on the
# same package stays red), an expired exception turns red, a tooling project counts like
# development.
#
#   Usage: scripts/__tests__/osv-bewerten.test.sh   (braucht python3 mit PyYAML)
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
mkdir -p "$T/web/apps/a" "$T/web/packages/b" "$T/py" "$T/fe" "$T/werkzeug"

# pnpm: workspace a hangs on b via link; b uses „lauf“ (→ „tief“), a has „bau“ only as devDependency.
cat > "$T/web/pnpm-lock.yaml" <<'E'
lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      bau: {specifier: ^1, version: 1.0.0}
  apps/a:
    dependencies:
      b: {specifier: workspace:*, version: link:../../packages/b}
  packages/b:
    dependencies:
      '@x/lauf': {specifier: ^2, version: 2.0.0(bau@1.0.0)}
packages: {}
snapshots:
  bau@1.0.0: {}
  '@x/lauf@2.0.0(bau@1.0.0)':
    dependencies:
      tief: 3.0.0
  tief@3.0.0: {}
E
# npm: „fe-lauf“ runtime, „fe-bau“ dev only.
cat > "$T/fe/package-lock.json" <<'E'
{"lockfileVersion": 3, "packages": {"": {"name": "fe"},
 "node_modules/fe-lauf": {"version": "1.0.0"},
 "node_modules/fe-bau": {"version": "1.0.0", "dev": true}}}
E
# uv: project needs „py-lauf“ (extra „bild“ → „py-bild“); „py-test“ only in dev-dependencies.
cat > "$T/py/uv.lock" <<'E'
version = 1
[[package]]
name = "projekt"
version = "0.1.0"
source = { editable = "." }
dependencies = [{ name = "py-lauf" }]
[package.optional-dependencies]
bild = [{ name = "py-bild" }]
[package.dev-dependencies]
dev = [{ name = "py-test" }]
[[package]]
name = "py-lauf"
version = "1.0.0"
source = { registry = "https://pypi.org/simple" }
[[package]]
name = "py-bild"
version = "1.0.0"
source = { registry = "https://pypi.org/simple" }
[[package]]
name = "py-test"
version = "1.0.0"
source = { registry = "https://pypi.org/simple" }
E
echo '{"lockfileVersion": 3, "packages": {"node_modules/tool": {"version": "1.0.0"}}}' > "$T/werkzeug/package-lock.json"

fund() { echo "{\"package\": {\"name\": \"$1\", \"version\": \"$2\"}, \"groups\": [{\"ids\": [\"$3\"], \"aliases\": [\"$4\"]}]}"; }
cat > "$T/osv.json" <<E
{"results": [
 {"source": {"path": "/src/web/pnpm-lock.yaml"}, "packages": [
   $(fund @x/lauf 2.0.0 GHSA-lauf CVE-1), $(fund tief 3.0.0 GHSA-tief CVE-2), $(fund bau 1.0.0 GHSA-bau CVE-3)]},
 {"source": {"path": "/src/fe/package-lock.json"}, "packages": [
   $(fund fe-lauf 1.0.0 GHSA-fe CVE-4), $(fund fe-bau 1.0.0 GHSA-febau CVE-5)]},
 {"source": {"path": "/src/py/uv.lock"}, "packages": [
   $(fund py-lauf 1.0.0 PYSEC-1 GHSA-py), $(fund py-bild 1.0.0 PYSEC-2 GHSA-bild), $(fund py-test 1.0.0 PYSEC-3 GHSA-test)]},
 {"source": {"path": "/src/werkzeug/package-lock.json"}, "packages": [$(fund tool 1.0.0 GHSA-tool CVE-6)]}
]}
E

lauf() { python3 scripts/audit/osv-bewerten.py "$T/osv.json" "$1" "$T" --heute 2026-12-06; }
ausnahme() { printf '[[ausnahme]]\npaket = "%s"\nids = ["%s"]\ngrund = "Test"\nbis = %s\n\n' "$1" "$2" "$3"; }
WERKZEUG=$'[werkzeug]\nlockfiles = ["werkzeug/package-lock.json"]\n'

echo "== Laufzeit und Entwicklung =="
printf '%s' "$WERKZEUG" > "$T/a0.toml"
out="$(lauf "$T/a0.toml")"; rc=$?
is "ohne Ausnahmen rot"                         "$rc" "1"
is "Laufzeit: jeder Workspace, Hülle, Extra"    "$(grep -c '^  ✗' <<<"$out")" "5"
for p in '@x/lauf' tief fe-lauf py-lauf py-bild; do
  grep -q "✗ .*: $p " <<<"$out" && ok "$p gilt als Laufzeit" || bad "$p gilt als Laufzeit" "✗-Zeile" "fehlt"
done
for p in bau fe-bau py-test tool; do
  grep -q "· .*: $p " <<<"$out" && ok "$p gilt als Entwicklung" || bad "$p gilt als Entwicklung" "·-Zeile" "fehlt"
done

echo "== Ausnahmen =="
{ printf '%s\n' "$WERKZEUG"
  ausnahme @x/lauf CVE-1 2027-01-31; ausnahme tief GHSA-tief 2027-01-31; ausnahme fe-lauf GHSA-fe 2027-01-31
  ausnahme py-lauf GHSA-py 2027-01-31; ausnahme py-bild PYSEC-2 2027-01-31; } > "$T/a1.toml"
out="$(lauf "$T/a1.toml")"; rc=$?
is "alle bewertet ⇒ grün (Alias reicht)"        "$rc" "0"
sed -i 's/GHSA-fe/GHSA-anders/' "$T/a1.toml"
out="$(lauf "$T/a1.toml")"; rc=$?
is "neue Meldung zum selben Paket ⇒ rot"        "$rc" "1"
grep -q 'Ungenutzte Ausnahmen: 1' <<<"$out" && ok "… und die alte Ausnahme gilt als ungenutzt" \
  || bad "ungenutzte Ausnahme genannt" "Ungenutzte Ausnahmen: 1" "$(grep Ungenutzt <<<"$out")"
sed -i 's/GHSA-anders/GHSA-fe/; s/2027-01-31/2026-12-01/' "$T/a1.toml"
out="$(lauf "$T/a1.toml")"; rc=$?
is "abgelaufene Ausnahme ⇒ rot"                 "$rc" "1"

echo "== Eingabe =="
printf '[[ausnahme]]\npaket = "x"\nids = ["A"]\nbis = 2027-01-01\n' > "$T/a2.toml"
lauf "$T/a2.toml" >/dev/null 2>&1; is "Ausnahme ohne Grund ⇒ Abbruch" "$?" "1"
printf '[[ausnahme]]\npaket = "x"\nids = ["A"]\ngrund = "g"\nbis = 2099-01-01\n' > "$T/a3.toml"
lauf "$T/a3.toml" >/dev/null 2>&1; is "länger als ein Jahr ⇒ Abbruch" "$?" "1"

echo
echo "osv-bewerten: $PASS/$TOTAL"
[[ "$PASS" == "$TOTAL" ]]
