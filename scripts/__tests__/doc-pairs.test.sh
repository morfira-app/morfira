#!/usr/bin/env bash
# Guard for scripts/audit/doc-pairs.py — the public documentation in two languages.
#
# Checked on a small throwaway git repo: a correct pair is green; a new public document without its
# German text, a German text without its English one, a stale fingerprint, a missing language
# switch, a link into the other language, a link to a missing file or heading are red; internal
# documents named in the scope file are not checked; `--stamp` makes a stale pair green again.
#
#   Usage: scripts/__tests__/doc-pairs.test.sh   (needs python3 and git)
set -uo pipefail
cd "$(dirname "$0")/../.."
SCRIPT="$PWD/scripts/audit/doc-pairs.py"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      expected: $2"; echo "      got: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }
says() { grep -qF -- "$2" <<<"$out" && ok "… $1" || bad "$1" "$2" "$out"; }

T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git -C "$T" init -q
mkdir -p "$T/docs/adr" "$T/scripts/audit"
printf 'CLAUDE.md\ndocs/adr/*\n' > "$T/scripts/audit/doc-pairs-scope.txt"

cat > "$T/README.de.md" <<'EOF'
[English](README.md) · **Deutsch**

# Morfira

Betrieb: [HTTPS](docs/HTTPS.de.md#zertifikat-importieren), Entscheidung: [ADR](docs/adr/0001-x.md).

## Schnellstart

Siehe [oben](#schnellstart). `[kein Link](FEHLT.md)` steht in Code.
EOF
cat > "$T/README.md" <<'EOF'
**English** · [Deutsch](README.de.md)

# Morfira

Operations: [HTTPS](docs/HTTPS.md#import-the-certificate), decision: [ADR](docs/adr/0001-x.md).

## Quick start

See [above](#quick-start).
EOF
cat > "$T/docs/HTTPS.de.md" <<'EOF'
[English](HTTPS.md) · **Deutsch**

# HTTPS

## Zertifikat importieren

Zurück zur [Übersicht](../README.de.md).
EOF
cat > "$T/docs/HTTPS.md" <<'EOF'
**English** · [Deutsch](HTTPS.de.md)

# HTTPS

## Import the certificate

Back to the [overview](../README.md).
EOF
echo '# ADR 1 — intern, nur deutsch' > "$T/docs/adr/0001-x.md"
echo '# Steuerdatei — intern' > "$T/CLAUDE.md"
run() { python3 "$SCRIPT" --root "$T" "$@"; }
out="$(run --stamp README.md docs/HTTPS.md)"; rc=$?
is "--stamp writes the fingerprint line"              "$rc" "0"
head -1 "$T/README.md" | grep -qE '^<!-- translated from README\.de\.md, sha256:[0-9a-f]{12} -->$' \
  && ok "… as the first line, naming the German file" || bad "fingerprint line" "<!-- translated from README.de.md, sha256:… -->" "$(head -1 "$T/README.md")"
sed -n 2p "$T/README.md" | grep -qF '**English** · [Deutsch](README.de.md)' \
  && ok "… and keeps the language switch below it" || bad "language switch kept" "line 2 = switch" "$(sed -n 2p "$T/README.md")"
git -C "$T" add -A

echo "== Correct pairs =="
out="$(run)"; rc=$?
is "two pairs, internal documents unpaired ⇒ green"   "$rc" "0"
says "both pairs counted" "2 pairs, 0 problems"

echo "== Pairs =="
echo '# Neu' > "$T/docs/NEU.md"; git -C "$T" add -A
out="$(run)"; rc=$?
is "new public document without German text ⇒ red"   "$rc" "1"
says "names the missing German file" "docs/NEU.md: no German NEU.de.md"
git -C "$T" rm -q -f docs/NEU.md
printf '[English](NUR.md) · **Deutsch**\n\n# Nur deutsch\n' > "$T/docs/NUR.de.md"; git -C "$T" add -A
out="$(run)"; rc=$?
is "German text without English one ⇒ red"           "$rc" "1"
says "names the missing English file" "docs/NUR.de.md: German text without English NUR.md"
grep -qF 'missing file NUR.md' <<<"$out" && bad "the missing half is reported once" "no link error" "$out" \
  || ok "… once, not again at its language switch"
git -C "$T" rm -q -f docs/NUR.de.md
echo '# Neue Entscheidung' > "$T/docs/adr/0002-y.md"; git -C "$T" add -A
out="$(run)"; rc=$?
is "new internal document in scope ⇒ green"          "$rc" "0"

echo "== Fingerprint =="
printf '\nNeuer Absatz.\n' >> "$T/docs/HTTPS.de.md"
out="$(run)"; rc=$?
is "German text changed after the translation ⇒ red" "$rc" "1"
says "asks to update and stamp" "docs/HTTPS.md: HTTPS.de.md changed since the translation"
run --stamp docs/HTTPS.md >/dev/null
out="$(run)"; rc=$?
is "after --stamp ⇒ green"                           "$rc" "0"
sed -i 1d "$T/README.md"
out="$(run)"; rc=$?
is "fingerprint line missing ⇒ red"                  "$rc" "1"
says "names the expected line" "README.md: first line must be <!-- translated from README.de.md"
run --stamp README.md >/dev/null

echo "== Language switch =="
sed -i 1d "$T/docs/HTTPS.de.md"
out="$(run)"; rc=$?
is "German file without language switch ⇒ red"      "$rc" "1"
says "names the expected switch" "docs/HTTPS.de.md: first line must be the language switch “[English](HTTPS.md) · **Deutsch**”"
sed -i '1i [English](HTTPS.md) · **Deutsch**' "$T/docs/HTTPS.de.md"
run --stamp docs/HTTPS.md >/dev/null
sed -i 's/^\*\*English\*\* · \[Deutsch\](README.de.md)$/English · German/' "$T/README.md"
out="$(run)"; rc=$?
is "English file with a wrong switch ⇒ red"         "$rc" "1"
says "second line named" "README.md: second line must be the language switch"
sed -i 's/^English · German$/**English** · [Deutsch](README.de.md)/' "$T/README.md"
out="$(run)"; rc=$?
is "switch restored ⇒ green"                         "$rc" "0"

echo "== Links =="
cp "$T/README.de.md" "$T/README.de.md.orig"
sed -i 's#docs/HTTPS.de.md#docs/HTTPS.md#' "$T/README.de.md"; run --stamp README.md >/dev/null
out="$(run)"; rc=$?
is "German text links an English document ⇒ red"    "$rc" "1"
says "names the German target" "README.de.md:5: German text links the English docs/HTTPS.md#zertifikat-importieren — link HTTPS.de.md"
cp "$T/README.de.md.orig" "$T/README.de.md"; rm "$T/README.de.md.orig"; run --stamp README.md >/dev/null
sed -i 's#(../README.md)#(../README.de.md)#' "$T/docs/HTTPS.md"
out="$(run)"; rc=$?
is "English text links a German document ⇒ red"    "$rc" "1"
says "names the English target" "docs/HTTPS.md:8: English text links the German ../README.de.md — link README.md"
sed -i 's#(../README.de.md)#(../README.md)#' "$T/docs/HTTPS.md"
sed -i 's#(docs/adr/0001-x.md)#(docs/adr/0009-weg.md)#' "$T/README.md"
out="$(run)"; rc=$?
is "link to a missing file ⇒ red"                   "$rc" "1"
says "names the link" "README.md:6: link to a missing file docs/adr/0009-weg.md"
sed -i 's#(docs/adr/0009-weg.md)#(docs/adr/0001-x.md)#' "$T/README.md"
sed -i 's/#import-the-certificate/#zertifikat-importieren/' "$T/README.md"
out="$(run)"; rc=$?
is "link to a heading the target does not have ⇒ red" "$rc" "1"
says "names the heading" "README.md:6: link to a missing heading docs/HTTPS.md#zertifikat-importieren"
sed -i 's/#zertifikat-importieren/#import-the-certificate/' "$T/README.md"
out="$(run)"; rc=$?
is "all links restored ⇒ green"                      "$rc" "0"

echo
echo "doc-pairs: $PASS/$TOTAL"
(( PASS == TOTAL ))
