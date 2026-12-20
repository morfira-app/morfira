#!/usr/bin/env bash
# Guard for scripts/lib/core-provision.sh.
#
# What relies on it:
#   • Seed and upgrade create the Apps→Core key with act_as if it is missing or weak —
#     and do NOT touch it if the AI runs through a third-party provider or Core is silent.
#   • Older keys of the same name are revoked, foreign ones never.
#   • The knowledge base is created according to CORE_EMBEDDER; a filled one never changes its embedder without a move.
#
# `curl` is imitated here: the functions talk to Core only over HTTP, and exactly these
# conversations are the subject of the check.
#
#   Usage: scripts/__tests__/core-provision.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()   { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad()  { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()   { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }
has()  { [[ "$2" == *"$3"* ]] && ok "$1" || bad "$1" "…$3…" "$2"; }

# The checks below read the German texts; the language is pinned so that no .env or locale decides it.
export MORFIRA_LANG=de
# shellcheck disable=SC1091
. scripts/lib/core-provision.sh

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
ENV="$TMP/env"
LOG="$TMP/calls"
SUITE_CORE_URL="http://core.test"
SUITE_CURL_OPTS=()
CORE_ADMIN_KEY="admin-schluessel-probe"
ARGS="$TMP/args"

STUB_MODEL_TEST_OK='{"ok":true,"tokens_in":1,"tokens_out":1}'

# --- imitated curl: answers per path, logs every call in $LOG ---
curl() {
  local method=GET url="" data="" wfmt="" auth="" admin="" fail=false status body header
  # Record every argument: a key must never appear here — what curl receives as an argument
  # is visible to every user of the host in `ps`.
  printf '%s\n' "$@" >> "$ARGS"
  while [[ $# -gt 0 ]]; do
    case "$1" in
      -X) method="$2"; shift 2 ;;
      -d) data="$2"; shift 2 ;;
      -w) wfmt="$2"; shift 2 ;;
      -H)
        # `-H @file` reads the header line from a file (that is how the keys travel); otherwise literal.
        header="$2"
        [[ "$header" == @* ]] && header="$(cat "${header#@}")"
        [[ "$header" == Authorization:* ]] && auth="${header#Authorization: Bearer }"
        [[ "$header" == X-Admin-Key:* ]] && admin="${header#X-Admin-Key: }"
        shift 2 ;;
      -fsS|-f) fail=true; shift ;;
      -*) shift ;;
      *) url="$1"; shift ;;
    esac
  done
  local path="${url#"$SUITE_CORE_URL"}"
  echo "$method $path ${data}" >> "$LOG"
  [[ "${STUB_CORE_DOWN:-0}" == "1" ]] && return 7
  status=200; body='{}'
  # The admin API requires the admin key — if it does not arrive, it answers like Core: 401.
  if [[ "$path" == /api/v1/admin/* && "$admin" != "$CORE_ADMIN_KEY" ]]; then
    status=401; body='{"code":"UNAUTHORIZED"}'
    printf '%s' "$body"; [[ -n "$wfmt" ]] && printf '\n%s' "$status"; return 0
  fi
  case "$method $path" in
    "GET /v1/morfira/setup-status")
      if [[ "$auth" == "stark" ]]; then body='{"identity":{"act_as":true},"knowledge":{"collections":[]}}'
      elif [[ "$auth" == "widerrufen" ]]; then status=401; body='{"code":"UNAUTHORIZED"}'
      else body='{"identity":{"act_as":false},"knowledge":{"collections":[]}}'; fi ;;
    "POST /api/v1/admin/api-keys") status=201; body='{"id":"id-neu","key":"kih_neu","name":"morfira-apps"}' ;;
    "GET /api/v1/admin/api-keys") body="${STUB_KEYS:-[]}" ;;
    "DELETE /api/v1/admin/api-keys/"*) status=204; body='' ;;
    "POST /api/v1/admin/collections/embedder-probe") status="${STUB_PROBE_STATUS:-200}"; body="{\"embedding_dim\":${STUB_DIM:-64},\"semantic\":true}" ;;
    "GET /api/v1/admin/collections") body="${STUB_COLLECTIONS:-[]}" ;;
    "POST /api/v1/admin/collections") status=201; body='{"id":"c1"}' ;;
    "PUT /api/v1/admin/collections/"*) status="${STUB_PUT_STATUS:-200}"; body='{"code":"EMBEDDER_CHANGE_NEEDS_MIGRATION"}' ;;
    "GET /api/v1/admin/settings") body="[{\"key\":\"notes_daily_timezone\",\"value\":\"${STUB_TZ:-UTC}\"}]" ;;
    "PUT /api/v1/admin/settings/"*) status="${STUB_TZ_PUT_STATUS:-200}"; body='{}' ;;
    "GET /api/v1/admin/models") status="${STUB_MODELS_STATUS:-200}"; body="${STUB_MODELS:-[]}" ;;
    "POST /api/v1/admin/models") status=201; body='{"id":"m1","name":"local"}' ;;
    "POST /api/v1/admin/models/m1/test") body="${STUB_MODEL_TEST:-$STUB_MODEL_TEST_OK}" ;;
    "GET /api/v1/admin/budgets") body="${STUB_BUDGETS:-[]}" ;;
    "POST /api/v1/admin/budgets") status=201; body='{"id":"b1"}' ;;
  esac
  if [[ "$fail" == "true" && "$status" -ge 400 ]]; then return 22; fi
  printf '%s' "$body"
  [[ -n "$wfmt" ]] && printf '\n%s' "$status"
  return 0
}

reset() { : > "$LOG"; : > "$ARGS"; printf 'FOO=bar\n' > "$ENV"; unset APPS_AI_BACKEND_KEY APPS_AI_BACKEND_BASE_URL STUB_CORE_DOWN \
  STUB_KEYS STUB_COLLECTIONS STUB_PUT_STATUS STUB_PROBE_STATUS STUB_DIM CORE_EMBEDDER CORE_EMBED_BASE CORE_EMBED_MODEL \
  STUB_TZ STUB_TZ_PUT_STATUS SUITE_TIMEZONE CORE_LLM CORE_LLM_BASE CORE_LLM_MODEL STUB_MODELS STUB_MODELS_STATUS \
  STUB_MODEL_TEST STUB_BUDGETS APPS_AI_DAILY_TOKEN_LIMIT; }

echo "== core-provision =="

# --- suite_env_set: file AND process environment ---
reset
suite_env_set "$ENV" APPS_AI_BACKEND_KEY "kih_ab-12.x"
is "angehängt, einfacher Wert ungequotet"  "$(grep '^APPS_AI_BACKEND_KEY=' "$ENV")" "APPS_AI_BACKEND_KEY=kih_ab-12.x"
suite_env_set "$ENV" APPS_AI_BACKEND_KEY "a/b|c&d"
is "Sonderzeichen: gequotet, unversehrt"   "$(grep '^APPS_AI_BACKEND_KEY=' "$ENV")" "APPS_AI_BACKEND_KEY='a/b|c&d'"
suite_env_set "$ENV" APPS_AI_BACKEND_KEY "neu&wert"
is "ersetzt statt verdoppelt"              "$(grep -c '^APPS_AI_BACKEND_KEY=' "$ENV")" "1"
is "ersetzter Wert steht in der Datei"     "$(grep '^APPS_AI_BACKEND_KEY=' "$ENV")" "APPS_AI_BACKEND_KEY='neu&wert'"
is "Prozess-Umgebung trägt den Wert"       "$APPS_AI_BACKEND_KEY" "neu&wert"
is "übrige Zeilen bleiben"                 "$(grep '^FOO=' "$ENV")" "FOO=bar"
is "…und liest sich wörtlich zurück"       "$(unset APPS_AI_BACKEND_KEY; suite_load_env "$ENV"; printf '%s' "$APPS_AI_BACKEND_KEY")" "neu&wert"

# --- Key: third-party provider ⇒ touch nothing ---
reset
export APPS_AI_BACKEND_BASE_URL="https://api.openai.com/v1" APPS_AI_BACKEND_KEY="sk-fremd"
out="$(suite_ensure_apps_core_key "$ENV")"
is "OpenAI-direkt: kein Aufruf an Core"    "$(wc -l < "$LOG" | tr -d ' ')" "0"
has "…und das wird gesagt"                 "$out" "nicht über Morfira Core"

# --- Key: present and strong ⇒ stays ---
reset
export APPS_AI_BACKEND_KEY="stark"
suite_ensure_apps_core_key "$ENV" > /dev/null
is "starker Schlüssel: nichts geändert"    "$SUITE_APPS_KEY_CHANGED" "false"
is "kein neuer Schlüssel angelegt"         "$(grep -c 'POST /api/v1/admin/api-keys' "$LOG")" "0"

# --- Key: present, but without act_as ⇒ create anew ---
reset
export APPS_AI_BACKEND_KEY="schwach"
suite_ensure_apps_core_key "$ENV" > /dev/null
is "schwacher Schlüssel wird ersetzt"      "$SUITE_APPS_KEY_CHANGED" "true"
is ".env trägt den neuen Schlüssel"        "$(grep '^APPS_AI_BACKEND_KEY=' "$ENV")" "APPS_AI_BACKEND_KEY=kih_neu"
is "Kennung des neuen Schlüssels gemerkt"  "$SUITE_APPS_KEY_ID" "id-neu"
has "angelegt mit api + act_as"            "$(grep 'POST /api/v1/admin/api-keys' "$LOG")" '"scopes":["api","act_as"]'

# --- Key: revoked ⇒ replace, do NOT leave it standing as an outage ---
reset
export APPS_AI_BACKEND_KEY="widerrufen"
out="$(suite_ensure_apps_core_key "$ENV")"
has "abgelehnter Schlüssel wird benannt"   "$out" "abgelehnt"
suite_ensure_apps_core_key "$ENV" > /dev/null
is "abgelehnter Schlüssel wird ersetzt"    "$SUITE_APPS_KEY_CHANGED" "true"

# --- Key: none there ⇒ create ---
reset
suite_ensure_apps_core_key "$ENV" > /dev/null
is "ohne Schlüssel: angelegt"              "$SUITE_APPS_KEY_CHANGED" "true"

# --- Key: Core silent ⇒ change nothing, abort nothing ---
reset
export APPS_AI_BACKEND_KEY="irgendwas" STUB_CORE_DOWN=1
suite_ensure_apps_core_key "$ENV" > /dev/null; rc=$?
is "Core schweigt: Rückgabe 0"             "$rc" "0"
is "…und nichts geändert"                  "$SUITE_APPS_KEY_CHANGED" "false"
is "….env unberührt"                       "$(grep -c '^APPS_AI_BACKEND_KEY=' "$ENV")" "0"

# --- Revocation: only older own, active keys ---
reset
export STUB_KEYS='[{"id":"alt","name":"morfira-apps","active":true},{"id":"id-neu","name":"morfira-apps","active":true},{"id":"fremd","name":"apps-wissen","active":true},{"id":"tot","name":"morfira-apps","active":false}]'
suite_revoke_old_apps_keys "id-neu" > /dev/null
is "genau der alte eigene wird widerrufen" "$(grep '^DELETE' "$LOG" | tr -d ' ')" "DELETE/api/v1/admin/api-keys/alt"

# --- Knowledge base: later ⇒ nothing ---
reset
export CORE_EMBEDDER=later
suite_ensure_knowledge_collection > /dev/null
is "later: kein Aufruf"                    "$(wc -l < "$LOG" | tr -d ' ')" "0"

# --- Knowledge base: test, no collection yet ⇒ probe, then create ---
reset
export CORE_EMBEDDER=test
suite_ensure_knowledge_collection > /dev/null
has "Dimension wird beim Embedder erfragt" "$(sed -n 1p "$LOG")" "POST /api/v1/admin/collections/embedder-probe"
has "angelegt mit Test-Embedder + Dimension" "$(grep '^POST /api/v1/admin/collections {' "$LOG")" '"name":"wissen","embedder_plugin":"hash_embedder","embedding_dim":64'

# --- Knowledge base: local without model ⇒ message, no call ---
reset
export CORE_EMBEDDER=local
out="$(suite_ensure_knowledge_collection)"
has "local ohne Modell wird benannt"       "$out" "CORE_EMBED_BASE und CORE_EMBED_MODEL"
is "…ohne Aufruf an Core"                  "$(wc -l < "$LOG" | tr -d ' ')" "0"

# --- Knowledge base: local with model ⇒ OpenAI-compatible endpoint ---
reset
export CORE_EMBEDDER=local CORE_EMBED_BASE="http://host.docker.internal:11434/v1" CORE_EMBED_MODEL="bge-m3" STUB_DIM=1024
suite_ensure_knowledge_collection > /dev/null
has "local: Modell über openai/…"          "$(grep '^POST /api/v1/admin/collections {' "$LOG")" '"model": "openai/bge-m3"'
has "local: Dimension aus der Probe"       "$(grep '^POST /api/v1/admin/collections {' "$LOG")" '"embedding_dim":1024'

# --- Knowledge base: E5 ⇒ with the prefixes the model was trained with (Core ADR-043) ---
reset
export CORE_EMBEDDER=local CORE_EMBED_BASE="http://embedder:80/v1" CORE_EMBED_MODEL="intfloat/multilingual-e5-small" STUB_DIM=384
suite_ensure_knowledge_collection > /dev/null
line="$(grep '^POST /api/v1/admin/collections {' "$LOG")"
has "E5: Frage-Präfix"                     "$line" '"query_prefix": "query: "'
has "E5: Abschnitts-Präfix"                "$line" '"document_prefix": "passage: "'
[[ "$(grep '^POST /api/v1/admin/collections {' "$LOG")" != *prefix* ]] || true
reset
export CORE_EMBEDDER=local CORE_EMBED_BASE="http://embedder:80/v1" CORE_EMBED_MODEL="bge-m3" STUB_DIM=1024
suite_ensure_knowledge_collection > /dev/null
line="$(grep '^POST /api/v1/admin/collections {' "$LOG")"
[[ "$line" != *prefix* ]] && ok "kein E5: keine Präfixe" || bad "kein E5: keine Präfixe" "ohne prefix" "$line"

# --- Knowledge base: openai ⇒ no key in the collection ---
reset
export CORE_EMBEDDER=openai STUB_DIM=1536
suite_ensure_knowledge_collection > /dev/null
line="$(grep '^POST /api/v1/admin/collections {' "$LOG")"
has "openai: Standardmodell"               "$line" '"model": "text-embedding-3-small"'
[[ "$line" != *api_key* ]] && ok "openai: kein Schlüssel in der Collection" || bad "openai: kein Schlüssel in der Collection" "ohne api_key" "$line"

# --- Knowledge base: filled with a different embedder ⇒ never switch directly ---
reset
export CORE_EMBEDDER=test STUB_COLLECTIONS='[{"id":"c9","name":"wissen"}]' STUB_PUT_STATUS=409
out="$(suite_ensure_knowledge_collection)"
has "gefüllt: der Umzug wird genannt"      "$out" "nur über den Umzug"
is "…und nichts angelegt"                  "$(grep -c '^POST /api/v1/admin/collections {' "$LOG")" "0"

# --- Knowledge base: probe fails ⇒ message, nothing created ---
reset
export CORE_EMBEDDER=test STUB_PROBE_STATUS=422
out="$(suite_ensure_knowledge_collection)"
has "Probe scheitert: wird gemeldet"       "$out" "antwortet nicht"
is "…und nichts angelegt"                  "$(grep -c '^POST /api/v1/admin/collections {' "$LOG")" "0"

# --- Time zone of the daily note (Core ADR-043) ---
reset
export SUITE_TIMEZONE="Europe/Vienna"
out="$(suite_ensure_daily_timezone)"
has "UTC ab Werk: wird gesetzt"            "$(grep '^PUT /api/v1/admin/settings/notes_daily_timezone' "$LOG")" '"value":"Europe/Vienna"'
has "…und das wird gesagt"                 "$out" "Europe/Vienna (war UTC)"

reset
export STUB_TZ="America/New_York" SUITE_TIMEZONE="Europe/Berlin"
out="$(suite_ensure_daily_timezone)"
is "von Hand gesetzt: bleibt"              "$(grep -c '^PUT /api/v1/admin/settings' "$LOG")" "0"
has "…und das wird gesagt"                 "$out" "America/New_York (bleibt)"

reset
export SUITE_TIMEZONE="UTC"
suite_ensure_daily_timezone > /dev/null
is "ausdrücklich UTC: nichts gesetzt"      "$(grep -c '^PUT /api/v1/admin/settings' "$LOG")" "0"

reset
timedatectl() { printf 'Etc/UTC\n'; }
is "Host auf UTC ⇒ Europe/Berlin"           "$(suite_host_timezone)" "Europe/Berlin"
timedatectl() { printf 'Europe/Zurich\n'; }
is "Host-Zone wird übernommen"             "$(suite_host_timezone)" "Europe/Zurich"
unset -f timedatectl

reset
export STUB_CORE_DOWN=1
out="$(suite_ensure_daily_timezone)"
has "Core schweigt: Meldung, kein Abbruch" "$out" "Core antwortet nicht"

reset
export SUITE_TIMEZONE="Europe/Vienna" STUB_TZ_PUT_STATUS=400
out="$(suite_ensure_daily_timezone)"
has "Core lehnt ab: wird gemeldet"         "$out" "nicht übernommen"

# --- No key as a curl argument (visible in `ps`) ---
reset
export APPS_AI_BACKEND_KEY="schwach"
suite_ensure_apps_core_key "$ENV" > /dev/null
is "Admin-Schlüssel kam bei Core an"       "$SUITE_APPS_KEY_CHANGED" "true"
is "…aber in keinem curl-Argument"         "$(grep -c "$CORE_ADMIN_KEY" "$ARGS")" "0"
is "Bearer-Schlüssel in keinem Argument"   "$(grep -c 'schwach' "$ARGS")" "0"

# --- The language of the instance (scripts/lib/texte.sh) ---
has "English instance: the library speaks English" \
  "$(suite_sprache_setzen en; CORE_EMBEDDER=later suite_ensure_knowledge_collection)" "no embedder chosen"

# --- Language model: the installer's choice arrives in Core's registry ---
# Until 2026-12 the installer asked for the address and only printed it; the registry stayed empty.
reset
out="$(suite_ensure_language_model)"
is "ohne CORE_LLM: kein Aufruf an Core"    "$(wc -l < "$LOG" | tr -d ' ')" "0"
is "…und keine Ausgabe (ältere Instanz)"   "$out" ""

reset
export CORE_LLM=later
suite_ensure_language_model > /dev/null
is "later: kein Aufruf an Core"            "$(wc -l < "$LOG" | tr -d ' ')" "0"

reset
export CORE_LLM=local CORE_LLM_BASE="http://host.docker.internal:11434/v1" CORE_LLM_MODEL="qwen2.5:7b-instruct"
out="$(suite_ensure_language_model)"
eintrag="$(grep 'POST /api/v1/admin/models {' "$LOG")"
has "local: Modell wird eingetragen"       "$eintrag" '"name": "local"'
has "…als OpenAI-kompatibel"               "$eintrag" '"litellm_model": "openai/qwen2.5:7b-instruct"'
has "…mit seiner Adresse"                  "$eintrag" '"api_base": "http://host.docker.internal:11434/v1"'
# host.docker.internal carries dots — by its text it would count as external, and every call would be pseudonymized.
has "…ausdrücklich als im Haus"            "$eintrag" '"data_location": "local"'
is "…und einmal gefragt"                   "$(grep -c 'POST /api/v1/admin/models/m1/test' "$LOG")" "1"
has "…mit begrenzter Wartezeit"            "$(cat "$ARGS")" "--max-time"
has "Antwort wird gemeldet"                "$out" "antwortet."

reset
export CORE_LLM=local CORE_LLM_BASE="http://host.docker.internal:11434/v1" CORE_LLM_MODEL="qwen2.5:7b-instruct"
export STUB_MODEL_TEST='{"ok":false,"error":"APIConnectionError: Connection refused"}'
out="$(suite_ensure_language_model)"; rc=$?
is "antwortet nicht: kein Abbruch"         "$rc" "0"
has "…der Grund steht da"                  "$out" "Connection refused"
has "…und was zu prüfen ist"               "$out" "OLLAMA_HOST=0.0.0.0"

reset
export CORE_LLM=local CORE_LLM_BASE="http://host.docker.internal:11434/v1" CORE_LLM_MODEL="qwen2.5:7b-instruct"
export STUB_MODELS='[{"id":"m0","name":"local","litellm_model":"openai/qwen2.5:7b-instruct","api_base":"http://host.docker.internal:11434/v1"}]'
out="$(suite_ensure_language_model)"
is "schon eingetragen: kein zweiter Eintrag" "$(grep -c 'POST /api/v1/admin/models' "$LOG")" "0"
has "…und das wird gesagt"                 "$out" "ist eingetragen"

# A person may have corrected the entry in the administration — the upgrade must not turn it back.
reset
export CORE_LLM=local CORE_LLM_BASE="http://host.docker.internal:11434/v1" CORE_LLM_MODEL="qwen2.5:7b-instruct"
export STUB_MODELS='[{"id":"m0","name":"local","litellm_model":"openai/llama3.1:8b","api_base":"http://192.168.1.55:8080/v1"}]'
out="$(suite_ensure_language_model)"
is "abweichender Eintrag bleibt"           "$(grep -cE '(POST|PUT) /api/v1/admin/models' "$LOG")" "0"
has "…die Abweichung wird benannt"         "$out" "anders als in der .env"

reset
export CORE_LLM=local CORE_LLM_MODEL="qwen2.5:7b-instruct"
out="$(suite_ensure_language_model)"
is "local ohne Adresse: kein Aufruf"       "$(wc -l < "$LOG" | tr -d ' ')" "0"
has "…und das wird gesagt"                 "$out" "CORE_LLM_BASE"

reset
export CORE_LLM=openai CORE_LLM_MODEL="gpt-4o-mini"
suite_ensure_language_model > /dev/null
eintrag="$(grep 'POST /api/v1/admin/models {' "$LOG")"
has "openai: Modell unter seinem Namen"    "$eintrag" '"name": "gpt-4o-mini"'
[[ "$eintrag" != *api_key* && "$eintrag" != *api_base* ]]
is "…ohne Schlüssel und Adresse im Eintrag" "$?" "0"

reset
export CORE_LLM=local CORE_LLM_BASE="http://x:1/v1" CORE_LLM_MODEL="m" STUB_MODELS_STATUS=500
out="$(suite_ensure_language_model)"; rc=$?
is "Core nennt keine Modelle: kein Abbruch" "$rc" "0"
is "…und kein Eintrag ins Blaue"           "$(grep -c 'POST /api/v1/admin/models' "$LOG")" "0"

# --- Core budget: the daily limit of the installation becomes Core's budget for all calls ---
reset
suite_ensure_core_budget > /dev/null
is "ohne Tagesgrenze: kein Aufruf an Core" "$(wc -l < "$LOG" | tr -d ' ')" "0"
reset
export APPS_AI_DAILY_TOKEN_LIMIT=0
suite_ensure_core_budget > /dev/null
is "Tagesgrenze 0: kein Aufruf an Core"    "$(wc -l < "$LOG" | tr -d ' ')" "0"

reset
export APPS_AI_DAILY_TOKEN_LIMIT=10000000
out="$(suite_ensure_core_budget)"
has "Budget für alle Aufrufe angelegt"     "$(grep 'POST /api/v1/admin/budgets' "$LOG")" '"scope_type":"global","limit_tokens":10000000,"enforce":true'
has "…und gemeldet"                        "$out" "10000000 Tokens je Tag"

reset
export APPS_AI_DAILY_TOKEN_LIMIT=10000000 STUB_BUDGETS='[{"id":"b0","scope_type":"global","limit_tokens":500,"enforce":false}]'
suite_ensure_core_budget > /dev/null
is "bestehendes Budget bleibt"             "$(grep -c 'POST /api/v1/admin/budgets' "$LOG")" "0"

reset
export APPS_AI_DAILY_TOKEN_LIMIT=10000000 STUB_BUDGETS='[{"id":"b0","scope_type":"agent","scope_ref":"x","limit_tokens":500}]'
suite_ensure_core_budget > /dev/null
is "Budget eines Agenten zählt nicht als Gesamtbudget" "$(grep -c 'POST /api/v1/admin/budgets' "$LOG")" "1"

echo "== $PASS/$TOTAL =="
[[ "$PASS" == "$TOTAL" ]]
