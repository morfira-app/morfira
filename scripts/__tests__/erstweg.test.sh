#!/usr/bin/env bash
# Guard: the first way of a stranger — scripts/bootstrap.sh and scripts/install.sh — runs cleanly.
#
# What relies on it (publication check 2026-12, finding I1/B11):
#   • Both write the .env via an unquoted heredoc (so that $(rnd) takes effect). Backticks in the
#     comments inside ran as commands: the first command of a stranger reported “Befehl
#     nicht gefunden” (command not found) three times, and the comments arrived garbled in the .env. What is checked is the result:
#     empty stderr, and every comment line of the .env stands literally so in the script.
#   • install.sh reported “Installation abgeschlossen” (installation complete) even if the bundle never became healthy.
#   • install.sh set OIDC as the default — without an identity provider the bundle did not start.
#   • Both wrote AI_MODEL, no Compose file read it.
#   • install.sh asked for the address of a local model and only printed it; the model never reached
#     Core's registry, and `host.docker.internal` did not resolve in the containers on Linux.
#   • No output of a script refers to an ADR number — the ADRs are not public.
#
# Runs without Docker: install.sh gets an imitation of docker, curl and sleep in the PATH.
#
#   Usage: scripts/__tests__/erstweg.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# Every comment line of the generated .env stands literally in the script — otherwise the shell changed it.
kommentare_wortgetreu() {
  local env="$1" skript="$2" fehlt=0 zeile
  while IFS= read -r zeile; do
    [[ "$zeile" == "#"* ]] || continue
    grep -qxF -- "$zeile" "$skript" || { echo "      verändert: $zeile"; fehlt=$((fehlt+1)); }
  done < "$env"
  echo "$fehlt"
}

echo "== bootstrap.sh =="
ENV_FILE="$TMP/bootstrap.env" scripts/bootstrap.sh > "$TMP/b.out" 2> "$TMP/b.err"
is "endet mit 0"                     "$?" "0"
is "stderr leer"                     "$(cat "$TMP/b.err")" ""
is ".env nur für den Besitzer (600)" "$(stat -c %a "$TMP/bootstrap.env")" "600"
is "Kommentare wortgetreu"           "$(kommentare_wortgetreu "$TMP/bootstrap.env" scripts/bootstrap.sh | tail -1)" "0"
grep -q '^AI_MODEL=' "$TMP/bootstrap.env"
is "kein totes AI_MODEL"             "$?" "1"
# The quick start has a daily limit too — until 2026-12 the AI quota only warned from the factory.
is "Tagesgrenze auch im Schnellstart" "$(grep '^APPS_AI_DAILY_TOKEN_LIMIT=' "$TMP/bootstrap.env")" "APPS_AI_DAILY_TOKEN_LIMIT=10000000"
ENV_FILE="$TMP/bootstrap.env" scripts/bootstrap.sh >/dev/null 2>&1
is "überschreibt keine bestehende .env" "$?" "1"

echo "== install.sh: .env (INSTALL_SKIP_UP) =="
# German by choice: the checks below read the German texts; the language would otherwise follow the
# locale of the machine (the language choice itself is guarded by texte.test.sh).
ohne_eingabe() {
  env -u APPS_AUTH_PROVIDER -u OIDC_ISSUER -u OIDC_CLIENT_ID -u OIDC_CLIENT_SECRET -u OIDC_REDIRECT_URI \
    MORFIRA_LANG=de INSTALL_NONINTERACTIVE=1 APPS_CORS_ORIGIN=https://morfira.test LLM_CHOICE=later CORE_EMBEDDER=later "$@"
}
ohne_eingabe ENV_FILE="$TMP/install.env" INSTALL_SKIP_UP=1 scripts/install.sh > "$TMP/i.out" 2> "$TMP/i.err" < /dev/null
is "endet mit 0"                     "$?" "0"
is "stderr leer"                     "$(cat "$TMP/i.err")" ""
is "Kommentare wortgetreu"           "$(kommentare_wortgetreu "$TMP/install.env" scripts/install.sh | tail -1)" "0"
is "Vorgabe: lokale Konten"          "$(grep '^APPS_AUTH_PROVIDER=' "$TMP/install.env")" "APPS_AUTH_PROVIDER=konten"
grep -q '^AI_MODEL=' "$TMP/install.env"
is "kein totes AI_MODEL"             "$?" "1"

# The language model and the daily limit stand in the .env, where scripts/core-einrichten.sh and the
# backend read them. Until 2026-12 the address of a local model was asked for and then only printed.
is "later: Wahl steht in der .env"   "$(grep '^CORE_LLM=' "$TMP/install.env")" "CORE_LLM=later"
is "… ohne Modell für Apps"          "$(grep '^APPS_AI_BACKEND_MODEL=' "$TMP/install.env")" "APPS_AI_BACKEND_MODEL="
grep -qE '^SUITE_VERSION=.+' "$TMP/install.env"
is "die .env nennt die installierte Version" "$?" "0"
is "Vorgabe: Abbilder holen, sonst bauen" "$(grep '^MORFIRA_IMAGES=' "$TMP/install.env")" "MORFIRA_IMAGES=auto"
is "Vorgabe: Tagesgrenze 10 Mio."    "$(grep '^APPS_AI_DAILY_TOKEN_LIMIT=' "$TMP/install.env")" "APPS_AI_DAILY_TOKEN_LIMIT=10000000"

ohne_eingabe ENV_FILE="$TMP/lokal.env" INSTALL_SKIP_UP=1 LLM_CHOICE=local LOCAL_MODEL=llama3.1:8b \
  APPS_AI_DAILY_TOKEN_LIMIT=0 scripts/install.sh > /dev/null 2> "$TMP/l.err" < /dev/null
is "lokales Modell: endet mit 0"     "$?" "0"
is "… stderr leer"                   "$(cat "$TMP/l.err")" ""
is "… Wahl"                          "$(grep '^CORE_LLM=' "$TMP/lokal.env")" "CORE_LLM=local"
is "… Adresse (Vorgabe)"             "$(grep '^CORE_LLM_BASE=' "$TMP/lokal.env")" "CORE_LLM_BASE=http://host.docker.internal:11434/v1"
is "… Modellname"                    "$(grep '^CORE_LLM_MODEL=' "$TMP/lokal.env")" "CORE_LLM_MODEL=llama3.1:8b"
is "… Apps fragt nach „local“"       "$(grep '^APPS_AI_BACKEND_MODEL=' "$TMP/lokal.env")" "APPS_AI_BACKEND_MODEL=local"
is "… Tagesgrenze 0 bleibt 0"        "$(grep '^APPS_AI_DAILY_TOKEN_LIMIT=' "$TMP/lokal.env")" "APPS_AI_DAILY_TOKEN_LIMIT=0"
# The address resolves in the containers only with this line (Docker engine on Linux).
is "host.docker.internal löst in Core und Apps auf" \
  "$(grep -c "extra_hosts: \['host.docker.internal:host-gateway'\]" docker-compose.morfira.yml)" "2"

ohne_eingabe ENV_FILE="$TMP/openai.env" INSTALL_SKIP_UP=1 LLM_CHOICE=openai CORE_OPENAI_API_KEY=sk-probe \
  scripts/install.sh > /dev/null 2>&1 < /dev/null
is "OpenAI: Modell steht in der .env" "$(grep '^CORE_LLM_MODEL=' "$TMP/openai.env")" "CORE_LLM_MODEL=gpt-4o-mini"
is "… und Apps fragt danach"         "$(grep '^APPS_AI_BACKEND_MODEL=' "$TMP/openai.env")" "APPS_AI_BACKEND_MODEL=gpt-4o-mini"

ohne_eingabe ENV_FILE="$TMP/grenze.env" INSTALL_SKIP_UP=1 APPS_AI_DAILY_TOKEN_LIMIT=viel scripts/install.sh > /dev/null 2>&1 < /dev/null
is "Tagesgrenze ohne Zahl: Abbruch"  "$?" "1"
[[ -f "$TMP/grenze.env" ]]
is "… und keine .env"                "$?" "1"

ohne_eingabe ENV_FILE="$TMP/falsch.env" INSTALL_SKIP_UP=1 APPS_AUTH_PROVIDER=irgendwas scripts/install.sh > /dev/null 2>&1 < /dev/null
is "unbekannter Anmeldeweg: Abbruch" "$?" "1"
[[ -f "$TMP/falsch.env" ]]
is "… und keine .env"                "$?" "1"

ohne_eingabe ENV_FILE="$TMP/oidc.env" INSTALL_SKIP_UP=1 APPS_AUTH_PROVIDER=oidc,konten \
  OIDC_ISSUER=https://idp.test OIDC_CLIENT_ID=morfira scripts/install.sh > /dev/null 2>&1 < /dev/null
is "OIDC kombiniert mit Konten geht" "$?" "0"
is "… Issuer übernommen"             "$(grep '^OIDC_ISSUER=' "$TMP/oidc.env")" "OIDC_ISSUER=https://idp.test"

# The questions about secrets read covertly (read -s) — never with visible input.
offen="$(grep -nE 'ask (OIDC_CLIENT_SECRET|CORE_OPENAI_API_KEY)' scripts/install.sh || true)"
is "Geheimnisse werden verdeckt gefragt" "$offen" ""

echo "== install.sh: Erfolg nur nach bestandenem Health-Check =="
FAKE="$TMP/bin"; mkdir -p "$FAKE"
printf '#!/usr/bin/env bash\nexit 0\n' > "$FAKE/docker"
printf '#!/usr/bin/env bash\nexit 0\n' > "$FAKE/sleep"
chmod +x "$FAKE/docker" "$FAKE/sleep"

printf '#!/usr/bin/env bash\nexit 7\n' > "$FAKE/curl"; chmod +x "$FAKE/curl"
ohne_eingabe PATH="$FAKE:$PATH" ENV_FILE="$TMP/krank.env" INSTALL_HEALTH_TRIES=3 \
  scripts/install.sh > "$TMP/krank.out" 2>&1 < /dev/null
is "Bündel nie gesund: Fehlercode"    "$?" "1"
grep -q 'Installation abgeschlossen' "$TMP/krank.out"
is "… und keine Erfolgsmeldung"       "$?" "1"
grep -q 'NICHT abgeschlossen' "$TMP/krank.out"
is "… sondern sagt, dass es scheiterte" "$?" "0"

# Counter-check: healthy ⇒ continue to the end (core-einrichten.sh hits only imitations and may
# fail — that deliberately does not abort the installation).
printf '#!/usr/bin/env bash\nexit 0\n' > "$FAKE/curl"
# A database container “exists”, so that core-einrichten.sh runs to its final line.
printf '#!/usr/bin/env bash\n[[ "$*" == *"ps -q db"* ]] && echo db-attrappe\nexit 0\n' > "$FAKE/docker"
ohne_eingabe PATH="$FAKE:$PATH" ENV_FILE="$TMP/gesund.env" INSTALL_HEALTH_TRIES=3 \
  CORE_SETUP_WAIT_TRIES=1 timeout 60 scripts/install.sh > "$TMP/gesund.out" 2>&1 < /dev/null
is "gesund: endet mit 0"              "$?" "0"
grep -q 'Installation abgeschlossen' "$TMP/gesund.out"
is "… mit Erfolgsmeldung"             "$?" "0"
grep -q 'konto-anlegen.sh' "$TMP/gesund.out"
is "… und nennt das erste Konto"      "$?" "0"
# Finding F8 (V1): the final line of core-einrichten.sh named the check address localhost:8081
# instead of the address under which the human calls up Morfira.
is "… Core-Verwaltung unter der eingegebenen Adresse" \
  "$(grep -o 'Core-Verwaltung liegt unter [^,]*' "$TMP/gesund.out")" \
  "Core-Verwaltung liegt unter https://morfira.test/core-console"

# The same healthy run in English: the installer speaks the chosen language to the end.
ohne_eingabe PATH="$FAKE:$PATH" ENV_FILE="$TMP/english.env" INSTALL_HEALTH_TRIES=3 \
  CORE_SETUP_WAIT_TRIES=1 timeout 60 scripts/install.sh --lang en > "$TMP/english.out" 2>&1 < /dev/null
is "English: exits with 0"            "$?" "0"
grep -q 'Installation complete' "$TMP/english.out"
is "… with the English success line"  "$?" "0"
is "… the .env names the language"    "$(grep '^MORFIRA_DEFAULT_LOCALE=' "$TMP/english.env")" "MORFIRA_DEFAULT_LOCALE=en"

echo "== install.sh: Daten einer anderen Installation (Befund L-Inst1) =="
# Volumes of the fixed project name `morfira` from an earlier or second installation: a new .env with new
# passwords did not fit them, and the start failed only in apps-migrate. Now the installer stops before
# the first question and says why. The imitation logs every docker call.
printf '#!/usr/bin/env bash\necho "$*" >> "%s/docker.log"\ncase "$*" in\n  *"volume ls"*"project=morfira"*) printf "morfira_pgdata\\nmorfira_core_data\\n" ;;\n  *"ps -aq"*"morfira-db"*) echo 0123abcd ;;\nesac\nexit 0\n' "$TMP" > "$FAKE/docker"
ohne_eingabe PATH="$FAKE:$PATH" ENV_FILE="$TMP/reste.env" INSTALL_HEALTH_TRIES=1 \
  timeout 60 scripts/install.sh > "$TMP/reste.out" 2>&1 < /dev/null
is "Reste vorhanden: Fehlercode"        "$?" "1"
is "… keine .env geschrieben"           "$([[ -e "$TMP/reste.env" ]] && echo da || echo fehlt)" "fehlt"
grep -q 'Abbruch, nichts geändert' "$TMP/reste.out"
is "… sagt, dass nichts geändert wurde" "$?" "0"
is "… nennt die Volumes"                "$(grep -o 'Volumes): .*' "$TMP/reste.out")" "Volumes): morfira_pgdata morfira_core_data"
is "… nennt den Datenbank-Container"    "$(grep -o 'Datenbank-Container: .*' "$TMP/reste.out")" "Datenbank-Container: morfira-db"
grep -q 'scripts/upgrade.sh' "$TMP/reste.out"
is "… nennt den Weg für eine weiter genutzte Installation" "$?" "0"
grep -q 'compose up\|up -d' "$TMP/docker.log"
is "… startet nichts"                   "$?" "1"
ohne_eingabe PATH="$FAKE:$PATH" ENV_FILE="$TMP/reste-en.env" timeout 60 scripts/install.sh --lang en \
  > "$TMP/reste-en.out" 2>&1 < /dev/null
grep -q 'aborting, nothing changed' "$TMP/reste-en.out"
is "… auch auf Englisch"                "$?" "0"
# Another project name leaves the volumes of `morfira` alone: the check asks for the chosen project.
: > "$TMP/docker.log"
ohne_eingabe PATH="$FAKE:$PATH" ENV_FILE="$TMP/zweite.env" COMPOSE_PROJECT_NAME=Zweite INSTALL_HEALTH_TRIES=1 \
  CORE_SETUP_WAIT_TRIES=1 DB_CONTAINER_NAME=zweite-db timeout 60 scripts/install.sh > "$TMP/zweite.out" 2>&1 < /dev/null
grep -q 'project=zweite' "$TMP/docker.log"
is "eigener Projektname: fragt nach diesem Projekt (klein geschrieben)" "$?" "0"
grep -q 'nichts geändert' "$TMP/zweite.out"
is "… und bricht wegen morfira nicht ab" "$?" "1"
# INSTALL_SKIP_UP starts nothing — there the check does not run (the tests above run on machines with an instance).
: > "$TMP/docker.log"
ohne_eingabe PATH="$FAKE:$PATH" ENV_FILE="$TMP/skip2.env" INSTALL_SKIP_UP=1 scripts/install.sh > /dev/null 2>&1 < /dev/null
is "INSTALL_SKIP_UP: ohne Prüfung, .env geschrieben" \
  "$(grep -c 'volume ls' "$TMP/docker.log")/$([[ -e "$TMP/skip2.env" ]] && echo da)" "0/da"

cd "$ROOT"
echo "== Ausgaben ohne ADR-Nummern =="
# The ADRs are not published: an output that refers to
# “ADR 0311” sends a stranger to a document he does not have. Comments may
# carry the identifier — they are for those who work on the source code.
adr_ausgaben="$(grep -rnE 'ADR[ -]?[0-9]{3,4}' scripts --include='*.sh' \
  | grep -v '^scripts/__tests__/' | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' | grep -vE '[[:space:]]#[^"]*ADR' || true)"
is "keine Skriptausgabe nennt eine ADR-Nummer" "$adr_ausgaben" ""

echo
echo "erstweg: $PASS/$TOTAL"
[[ "$PASS" == "$TOTAL" ]]
