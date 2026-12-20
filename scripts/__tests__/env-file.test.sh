#!/usr/bin/env bash
# Guard for scripts/lib/env-file.sh: the .env is read, not executed.
#
# What relies on it:
#   • upgrade.sh/backup.sh/restore.sh and the other operations scripts load the .env via
#     suite_load_env. Until 2026-09-24 they did so with `set -a; . ./.env` — a value with `$(…)`
#     ran a command on the next upgrade, one with spaces aborted the loading.
#   • install.sh, enable-tls.sh and suite_env_set write values via suite_env_value — so that
#     they come back literally, in the scripts as in Docker Compose.
#
#   Usage: scripts/__tests__/env-file.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

# shellcheck disable=SC1091
. scripts/lib/env-file.sh

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ENV="$TMP/env"
MARKE="$TMP/ausgefuehrt"

echo "== env-file =="

# --- 1. Reading: the forms that occur in an .env ---
cat > "$ENV" <<EOF
# Kommentar
DB_USER=morfira

export EXPORTIERT=ja
MIT_LEERZEICHEN=openid profile email
MIT_KOMMENTAR=wert # dahinter ein Kommentar
MIT_RAUTE=a#b
EINFACH='wörtlich \$(touch $MARKE) \`touch $MARKE\` ; # kein Kommentar'
DOPPELT="sagt \\"hallo\\" # auch kein Kommentar"
LEER=
URL=https://192.0.2.10/api/auth/oidc/callback
CRLF=zeile\r
BEFEHL=\$(touch $MARKE)
EOF
# The last line is deliberately invalid — first load without it, then check individually.
sed -i 's/\\r$/\r/' "$ENV"
grep -v '^BEFEHL=' "$ENV" > "$TMP/gut"
( suite_load_env "$TMP/gut" 2>/dev/null
  printf '%s\n' "$DB_USER" "$EXPORTIERT" "$MIT_LEERZEICHEN" "$MIT_KOMMENTAR" "$MIT_RAUTE" "$EINFACH" \
    "$DOPPELT" "[$LEER]" "$URL" "[$CRLF]" ) > "$TMP/werte"
mapfile -t W < "$TMP/werte"
is "einfache Zuweisung"                         "${W[0]:-}" "morfira"
is "export davor"                               "${W[1]:-}" "ja"
is "Leerzeichen ohne Anführungszeichen: ganz"   "${W[2]:-}" "openid profile email"
is "Kommentar nach Leerraum wird abgeschnitten" "${W[3]:-}" "wert"
is "Raute ohne Leerraum gehört zum Wert"        "${W[4]:-}" "a#b"
is "einfache Anführungszeichen: wörtlich"       "${W[5]:-}" "wörtlich \$(touch $MARKE) \`touch $MARKE\` ; # kein Kommentar"
is "doppelte Anführungszeichen mit \\\""        "${W[6]:-}" 'sagt "hallo" # auch kein Kommentar'
is "leerer Wert"                                "${W[7]:-}" "[]"
is "URL unverändert"                            "${W[8]:-}" "https://192.0.2.10/api/auth/oidc/callback"
is "Windows-Zeilenende entfernt"                "${W[9]:-}" "[zeile]"
[[ ! -e "$MARKE" ]] && ok "nichts aus der Datei wurde ausgeführt" || bad "nichts ausgeführt" "keine Datei $MARKE" "angelegt"

# --- 2. What the shell would have executed or resolved aborts loudly ---
printf 'A=1\nBEFEHL=$(touch %s)\n' "$MARKE" > "$TMP/befehl"
out="$( (suite_load_env "$TMP/befehl") 2>&1 )"; rc=$?
[[ $rc -ne 0 ]] && ok "\$(…) ohne Anführungszeichen: Abbruch" || bad "\$(…): Abbruch" "Rückgabe ≠ 0" "0"
[[ "$out" == *":2 (BEFEHL)"* ]] && ok "…mit Datei, Zeile und Name" || bad "…mit Zeile und Name" ":2 (BEFEHL)" "$out"
[[ ! -e "$MARKE" ]] && ok "…und ohne Ausführung" || bad "…ohne Ausführung" "keine Datei $MARKE" "angelegt"
printf 'VERWEIS="${HOME}/x"\n' > "$TMP/verweis"
( suite_load_env "$TMP/verweis" ) 2>/dev/null && bad "Verweis in \"…\": Abbruch" "Rückgabe ≠ 0" "0" || ok "Verweis in \"…\": Abbruch statt stiller anderer Wert"
printf 'KEIN ZUWEISUNG\n' > "$TMP/kaputt"
( suite_load_env "$TMP/kaputt" ) 2>/dev/null && bad "keine Zuweisung: Abbruch" "Rückgabe ≠ 0" "0" || ok "keine Zuweisung: Abbruch"
printf "OFFEN='ohne Ende\n" > "$TMP/offen"
( suite_load_env "$TMP/offen" ) 2>/dev/null && bad "offenes Anführungszeichen: Abbruch" "Rückgabe ≠ 0" "0" || ok "offenes Anführungszeichen: Abbruch"
( suite_load_env "$TMP/fehlt-nicht-da" ) 2>/dev/null && bad "fehlende Datei: Abbruch" "Rückgabe ≠ 0" "0" || ok "fehlende Datei: Abbruch"

# --- 3. Writing: round trip through suite_env_value and back ---
WERTE=(
  "0123456789abcdef"
  "https://idp.example.com/realms/firma"
  'geheim$(touch MARKE);`id`'
  'mit Leerzeichen und # Raute'
  'dollar$HOME und \\ Backslash'
  ''
)
: > "$ENV"
i=0
for w in "${WERTE[@]}"; do
  printf 'W%d=%s\n' "$i" "$(suite_env_value "$w")" >> "$ENV"; i=$((i+1))
done
is "sichere Zeichen bleiben ungequotet" "$(sed -n 1p "$ENV")" "W0=0123456789abcdef"
is "URL bleibt ungequotet"              "$(sed -n 2p "$ENV")" "W1=https://idp.example.com/realms/firma"
is "Sonderzeichen werden gequotet"      "$(sed -n 3p "$ENV")" "W2='geheim\$(touch MARKE);\`id\`'"
i=0
for w in "${WERTE[@]}"; do
  got="$(suite_load_env "$ENV" 2>&1 && eval "printf '%s' \"\${W$i}\"")"
  is "Rundreise Wert $i"                "$got" "$w"
  i=$((i+1))
done
suite_env_value "it's" >/dev/null 2>&1 && bad "Wert mit ' wird abgelehnt" "Rückgabe ≠ 0" "0" || ok "Wert mit ' wird abgelehnt statt verbogen"
suite_env_value $'zwei\nzeilen' >/dev/null 2>&1 && bad "Zeilenumbruch wird abgelehnt" "Rückgabe ≠ 0" "0" || ok "Zeilenumbruch wird abgelehnt"

# --- 4. Docker Compose reads the same values (parsing only, no start) ---
# `config` prints a literal `$` as `$$` (the output is itself a Compose file again);
# only this escaping is translated back.
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  cat > "$TMP/compose.yml" <<'EOF'
services:
  probe:
    image: scratch
    environment:
      W2: ${W2}
      W3: ${W3}
      W4: ${W4}
EOF
  for n in 2 3 4; do
    got="$(env -u W2 -u W3 -u W4 docker compose -f "$TMP/compose.yml" --env-file "$ENV" config --format json 2>/dev/null \
      | python3 -c "import json,sys; print(json.load(sys.stdin)['services']['probe']['environment']['W$n'].replace('\$\$', '\$'), end='')")"
    is "Compose liest Wert $n wörtlich"    "$got" "${WERTE[$n]}"
  done
else
  echo "  ⚠ Docker Compose nicht verfügbar — Abgleich mit Compose übersprungen."
fi

# --- 5. No operations script executes the .env any more ---
treffer="$(grep -nE '(^|[;&{[:space:]])(\.|source)[[:space:]]+"?[^[:space:]]*\.?env("|[[:space:]]|;|$)|set -a;' scripts/*.sh scripts/lib/*.sh \
  | grep -v '^scripts/lib/env-file.sh:' || true)"
is "kein 'set -a; . .env' in scripts/"   "$treffer" ""

# --- 6. Adding a missing key (suite_env_nachtragen): once, with a comment, never over a set value ---
printf 'A=1\nexport LEER_GESETZT=\n' > "$TMP/nachtrag"
suite_env_nachtragen "$TMP/nachtrag" NEU wert "added by the test"
is "a missing key is appended (return 0)"  "$?" "0"
suite_env_nachtragen "$TMP/nachtrag" NEU anders "added again"
is "a present key is left alone (return 1)" "$?" "1"
suite_env_nachtragen "$TMP/nachtrag" LEER_GESETZT wert "empty"
is "an empty assignment counts as set"     "$?" "1"
is "the value and its comment"             "$(grep -B1 '^NEU=' "$TMP/nachtrag" | tr '\n' '|')" "# added by the test|NEU=wert|"
( suite_load_env "$TMP/nachtrag" && printf '%s' "$NEU" ) > "$TMP/nachtrag.wert" 2>&1
is "the file still loads"                  "$(cat "$TMP/nachtrag.wert")" "wert"
suite_env_nachtragen "$TMP/nachtrag" ZEILE $'a\nb' "line break" 2>/dev/null
is "an unsafe value is refused (return 2)" "$?" "2"

echo "== $PASS/$TOTAL =="
[[ "$PASS" == "$TOTAL" ]]
