#!/usr/bin/env bash
# Morfira — connect Apps to Morfira Core so that Core sees who is asking and the
# knowledge base searches by meaning (Core ADR-022, Apps ADR 0155).
#
# WHY THIS EXISTS: Two things were wrong in NO standard installation until 2026-09 — measured in
# the Second Brain spike (V1/V2):
#
#   • Apps addressed Core with the bootstrap key (`CORE_API_KEY`). It carries only `api`, and Core
#     takes over the identity sent along exclusively from keys with `act_as` (ADR-018). Every
#     Apps user was therefore anonymous: private notes impossible, documents with access restrictions
#     invisible to everyone. The key was documented as manual work in DEPLOYMENT.md — nobody
#     did it, and nothing reported it.
#   • The knowledge base was created by hand, mostly with the test embedder, which only counts letters.
#
# Usage (from a script in the repo root, AFTER `suite_detect_runtime` and loading the .env):
#   . scripts/lib/core-provision.sh
#   suite_ensure_apps_core_key "$ENV_FILE"   # sets SUITE_APPS_KEY_CHANGED=true|false
#   suite_ensure_knowledge_collection        # after CORE_EMBEDDER (installer, E5-B)
#   suite_ensure_daily_timezone              # daily note in people's time (Core ADR-043)
#   suite_ensure_language_model              # after CORE_LLM (installer): the model in Core's registry
#   suite_ensure_core_budget                 # after APPS_AI_DAILY_TOKEN_LIMIT: Core's global budget
#
# Both functions are idempotent and never abort a script: what does not work, they report — the
# open item is also shown afterwards by the setup status in Apps.
#
# Guard: scripts/__tests__/core-provision.test.sh (root CI job `bundle`).

# suite_env_value (writing into the .env) — the library sits next to this one.
# shellcheck disable=SC1091
. "$(dirname "${BASH_SOURCE[0]}")/env-file.sh"
# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

SUITE_APPS_KEY_NAME="morfira-apps"
SUITE_KNOWLEDGE_COLLECTION="${SUITE_KNOWLEDGE_COLLECTION:-wissen}"

# Sets KEY=VALUE in the .env AND in the process environment — Compose prefers the environment over
# --env-file (the same lesson as suite_stamp_version in suite-version.sh). The value is written
# the way suite_load_env and Compose read it back literally (scripts/lib/env-file.sh);
# one that cannot be stored safely aborts instead of bending the .env.
suite_env_set() {
  local file="$1" key="$2" value="$3" rendered escaped
  rendered="$(suite_env_value "$value")" || return 1
  escaped="$(printf '%s' "$rendered" | sed 's/[&|\\]/\\&/g')"
  if grep -q "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=${escaped}|" "$file"
  else
    printf '\n%s=%s\n' "$key" "$rendered" >> "$file"
  fi
  export "$key=$value"
}

# Core admin API (X-Admin-Key). Puts the response body into SUITE_CORE_BODY and the HTTP status into
# SUITE_CORE_HTTP_STATUS, so that a 409 stays distinguishable from a network error (000).
# Do NOT call it inside `$(…)`: a subshell would take both variables to the grave — the first draft did
# exactly that, and every creation counted as failed (found by core-provision.test.sh).
#
# Keys travel as a header FILE (`-H @<(…)`), never as an argument: the arguments of a running
# `curl` are visible to every user of the host in `ps` — and the admin key may do anything in Core.
# `printf` is built in and does not show up as a process of its own.
suite_core_admin() {
  local method="$1" path="$2" data="${3:-}" out
  # SUITE_CORE_MAX_TIME (seconds) bounds a call that waits for a model — without it curl waits forever.
  out="$(curl -sS "${SUITE_CURL_OPTS[@]}" ${SUITE_CORE_MAX_TIME:+--max-time "$SUITE_CORE_MAX_TIME"} \
    -X "$method" -w $'\n%{http_code}' \
    -H @<(printf 'X-Admin-Key: %s\n' "${CORE_ADMIN_KEY:-}") -H 'Content-Type: application/json' \
    ${data:+-d "$data"} "$SUITE_CORE_URL/api/v1/admin$path" 2>/dev/null)" || out=$'\n000'
  SUITE_CORE_HTTP_STATUS="${out##*$'\n'}"
  SUITE_CORE_BODY="${out%$'\n'*}"
}

# Does this key carry `act_as`? Prints: yes | no | rejected | unreachable. Core itself is asked
# through the same endpoint the setup status in Apps uses
# (GET /v1/morfira/setup-status). `rejected` (401/403) is NOT an outage: a revoked or
# wrong key must be replaced — reading it as "Core is not answering" would mean leaving it in
# place forever (found in the end-to-end run).
suite_core_key_acts_as() {
  local key="$1" out status body
  out="$(curl -sS "${SUITE_CURL_OPTS[@]}" -w $'\n%{http_code}' -H @<(printf 'Authorization: Bearer %s\n' "$key") \
    "$SUITE_CORE_URL/v1/morfira/setup-status" 2>/dev/null)" || { echo unreachable; return 0; }
  status="${out##*$'\n'}"
  body="${out%$'\n'*}"
  case "$status" in
    401|403) echo rejected; return 0 ;;
    200) ;;
    *) echo unreachable; return 0 ;;
  esac
  printf '%s' "$body" | python3 -c "
import json, sys
try:
    print('yes' if json.load(sys.stdin)['identity']['act_as'] else 'no')
except Exception:
    print('unreachable')"
}

# Makes sure APPS_AI_BACKEND_KEY is a Core key with `api` + `act_as` (E2).
# Creates it through Core's admin API if it is missing or lacks act_as, and writes it into the .env.
# Recreating the container is up to the caller (SUITE_APPS_KEY_CHANGED=true).
suite_ensure_apps_core_key() {
  local env_file="$1" state resp key
  SUITE_APPS_KEY_CHANGED=false
  SUITE_APPS_KEY_ID=""

  # If Apps' AI does not go through Core at all (OpenAI direct), APPS_AI_BACKEND_KEY is the key
  # of a third-party provider — overwriting it would mean switching off the operator's AI.
  if [[ -n "${APPS_AI_BACKEND_BASE_URL:-}" ]]; then
    t core_provision.ki_fremd
    return 0
  fi
  if [[ -n "${APPS_AI_BACKEND_KEY:-}" ]]; then
    state="$(suite_core_key_acts_as "$APPS_AI_BACKEND_KEY")"
    case "$state" in
      yes)
        t core_provision.schluessel_ok
        return 0 ;;
      unreachable)
        t core_provision.core_antwortet_nicht "$SUITE_CORE_URL"
        return 0 ;;
    esac
    if [[ "$state" == "rejected" ]]; then
      t core_provision.schluessel_abgelehnt
    else
      t core_provision.ohne_act_as
    fi
  fi

  suite_core_admin POST /api-keys "{\"name\":\"$SUITE_APPS_KEY_NAME\",\"scopes\":[\"api\",\"act_as\"]}"
  resp="$SUITE_CORE_BODY"
  if [[ "$SUITE_CORE_HTTP_STATUS" != "201" ]]; then
    t core_provision.anlegen_fehlgeschlagen "$SUITE_CORE_HTTP_STATUS"
    return 0
  fi
  read -r key SUITE_APPS_KEY_ID < <(printf '%s' "$resp" | python3 -c "
import json, sys
d = json.load(sys.stdin)
print(d['key'], d['id'])")
  suite_env_set "$env_file" APPS_AI_BACKEND_KEY "$key"
  SUITE_APPS_KEY_CHANGED=true
  t core_provision.angelegt "$env_file"
}

# Revokes older keys of the same name — call only AFTER the restart, otherwise the still-running
# apps-backend loses its access in the middle of operation.
suite_revoke_old_apps_keys() {
  local keep="${1:-$SUITE_APPS_KEY_ID}" ids id
  [[ -n "$keep" ]] || return 0
  suite_core_admin GET /api-keys
  ids="$(printf '%s' "$SUITE_CORE_BODY" | python3 -c "
import json, sys
try:
    rows = json.load(sys.stdin)
except Exception:
    rows = []
print(' '.join(r['id'] for r in rows if r.get('name') == '$SUITE_APPS_KEY_NAME' and r.get('id') != '$keep' and r.get('active')))")"
  for id in $ids; do
    suite_core_admin DELETE "/api-keys/$id"
    t core_provision.widerrufen "$id"
  done
}

# The knowledge base after the installer choice (CORE_EMBEDDER: local | openai | test | later, E5-B).
# Creates the collection if it does not exist; switches an EMPTY one to the chosen embedder;
# never a filled one — that changes only through the migration (ADR-022), which re-embeds everything.
suite_ensure_knowledge_collection() {
  local choice="${CORE_EMBEDDER:-later}" plugin options probe dim existing body resp
  case "$choice" in
    later)
      t core_provision.kein_embedder
      return 0 ;;
    test)
      plugin="hash_embedder"; options='{"dim":64}' ;;
    local)
      plugin="litellm_embeddings"
      options="$(CORE_EMBED_MODEL="${CORE_EMBED_MODEL:-}" CORE_EMBED_BASE="${CORE_EMBED_BASE:-}" python3 -c "
import json, os
# litellm addresses an OpenAI-compatible endpoint as 'openai/<model>'; the key is meaningless
# locally, the OpenAI client just demands one.
opts = {'model': 'openai/' + os.environ['CORE_EMBED_MODEL'], 'api_base': os.environ['CORE_EMBED_BASE'], 'api_key': 'local'}
# E5 models are trained with the 'query: '/'passage: ' prefixes; without them almost every text sits close to
# every other (Core ADR-043, measured on the instance: 0.92–0.95 between unrelated notes).
if 'e5' in os.environ['CORE_EMBED_MODEL'].lower():
    opts.update({'query_prefix': 'query: ', 'document_prefix': 'passage: '})
print(json.dumps(opts))")" ;;
    openai)
      plugin="litellm_embeddings"
      # litellm in Core reads the key from OPENAI_API_KEY (Compose: CORE_OPENAI_API_KEY) —
      # it does not belong in the collection.
      options="$(CORE_EMBED_MODEL="${CORE_EMBED_MODEL:-text-embedding-3-small}" python3 -c "
import json, os
print(json.dumps({'model': os.environ['CORE_EMBED_MODEL']}))")" ;;
    *)
      t core_provision.embedder_unbekannt "$choice"
      return 0 ;;
  esac
  if [[ "$choice" == "local" && ( -z "${CORE_EMBED_MODEL:-}" || -z "${CORE_EMBED_BASE:-}" ) ]]; then
    t core_provision.local_unvollstaendig
    return 0
  fi

  # Core asks the embedder itself for the dimension — nobody should have to know it.
  suite_core_admin POST /collections/embedder-probe \
    "{\"embedder_plugin\":\"$plugin\",\"embedder_options\":$options}"
  probe="$SUITE_CORE_BODY"
  if [[ "$SUITE_CORE_HTTP_STATUS" != "200" ]]; then
    t core_provision.embedder_antwortet_nicht "$plugin" "$SUITE_CORE_HTTP_STATUS" "$(printf '%s' "$probe" | head -c 200)"
    return 0
  fi
  dim="$(printf '%s' "$probe" | python3 -c "import json,sys; print(json.load(sys.stdin)['embedding_dim'])")"

  suite_core_admin GET /collections
  existing="$(printf '%s' "$SUITE_CORE_BODY" | python3 -c "
import json, sys
rows = [r for r in json.load(sys.stdin) if r.get('name') == '$SUITE_KNOWLEDGE_COLLECTION']
print(json.dumps(rows[0]) if rows else '')" 2>/dev/null)"
  body="{\"embedder_plugin\":\"$plugin\",\"embedding_dim\":$dim,\"embedder_options\":$options}"

  if [[ -z "$existing" ]]; then
    suite_core_admin POST /collections "{\"name\":\"$SUITE_KNOWLEDGE_COLLECTION\",${body:1}"
    resp="$SUITE_CORE_BODY"
    if [[ "$SUITE_CORE_HTTP_STATUS" == "201" ]]; then
      t core_provision.wissensbasis_angelegt "$SUITE_KNOWLEDGE_COLLECTION" "$plugin" "$dim"
    else
      t core_provision.wissensbasis_fehlgeschlagen "$SUITE_CORE_HTTP_STATUS" "$(printf '%s' "$resp" | head -c 200)"
    fi
    return 0
  fi

  local id
  id="$(printf '%s' "$existing" | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")"
  suite_core_admin PUT "/collections/$id" "$body"
  resp="$SUITE_CORE_BODY"
  case "$SUITE_CORE_HTTP_STATUS" in
    200) t core_provision.wissensbasis_nutzt "$SUITE_KNOWLEDGE_COLLECTION" "$plugin" "$dim" ;;
    409)
      t core_provision.wissensbasis_gefuellt "$SUITE_KNOWLEDGE_COLLECTION" ;;
    *) t core_provision.wissensbasis_nicht_angepasst "$SUITE_CORE_HTTP_STATUS" "$(printf '%s' "$resp" | head -c 200)" ;;
  esac
  return 0
}

# The time zone of this machine as an IANA name — or Europe/Berlin if it runs on UTC. Servers
# almost always run on UTC; the people who write the daily note do not. The target segment is
# German-speaking, hence this default instead of UTC (the same as `ai.usage.timezone` in Apps).
suite_host_timezone() {
  local tz=""
  tz="$(timedatectl show -p Timezone --value 2>/dev/null || true)"
  [[ -z "$tz" && -r /etc/timezone ]] && tz="$(head -n1 /etc/timezone)"
  [[ -z "$tz" && -L /etc/localtime ]] && tz="$(readlink /etc/localtime | sed 's|.*/zoneinfo/||')"
  case "$tz" in
    ""|UTC|Etc/UTC|Etc/Universal|Universal|Zulu|Etc/Zulu|GMT|Etc/GMT) tz="Europe/Berlin" ;;
  esac
  printf '%s' "$tz"
}

# The daily note (quick capture, "Today") computes in `notes_daily_timezone` — UTC by default. On
# the instance, quick capture therefore stamped 06:39 at 08:39 local time, and between 0 and
# 2 a.m. an entry landed on the previous day (Core ADR-043).
#
# It is set only while Core still has the factory value UTC — what a person has configured
# stays. Anyone who explicitly wants UTC writes SUITE_TIMEZONE=UTC into the .env.
suite_ensure_daily_timezone() {
  local want="${SUITE_TIMEZONE:-}" current
  [[ -z "$want" ]] && want="$(suite_host_timezone)"
  suite_core_admin GET /settings
  if [[ "$SUITE_CORE_HTTP_STATUS" != "200" ]]; then
    t core_provision.zeitzone_core_antwortet_nicht "$SUITE_CORE_HTTP_STATUS"
    return 0
  fi
  current="$(printf '%s' "$SUITE_CORE_BODY" | python3 -c "
import json, sys
rows = [r for r in json.load(sys.stdin) if r.get('key') == 'notes_daily_timezone']
print(rows[0].get('value', '') if rows else '')" 2>/dev/null)"
  if [[ -z "$current" ]]; then
    t core_provision.zeitzone_fehlt
    return 0
  fi
  if [[ "$current" != "UTC" || "$want" == "UTC" ]]; then
    t core_provision.zeitzone_bleibt "$current"
    return 0
  fi
  suite_core_admin PUT /settings/notes_daily_timezone "{\"value\":\"$want\"}"
  if [[ "$SUITE_CORE_HTTP_STATUS" == "200" ]]; then
    t core_provision.zeitzone_gesetzt "$want"
  else
    t core_provision.zeitzone_fehlgeschlagen "$want" "$SUITE_CORE_HTTP_STATUS" "$(printf '%s' "$SUITE_CORE_BODY" | head -c 200)"
  fi
  return 0
}

# The name under which the installer's local model stands in Core's registry — and under which Apps
# asks for it (APPS_AI_BACKEND_MODEL). Fixed, so that a later change of the model behind it does not
# break any setting that names it.
SUITE_LOCAL_MODEL_NAME="local"

# The language model after the installer choice (CORE_LLM: local | openai | later).
#
# Until 2026-12 the installer asked for the address of a local model and then only printed it: Core's
# registry stayed empty, and every AI call of a fresh instance ended in "Unknown model". The same
# held for the OpenAI choice — the key was in the .env, but no model that used it.
#
# Creates the entry if it is missing and then asks the model once whether it answers. An entry that
# exists is NEVER changed: a person may have corrected it in the administration, and this function
# runs again at every upgrade. Without CORE_LLM (older installations) nothing happens.
suite_ensure_language_model() {
  local choice="${CORE_LLM:-}" name body existing id antwort
  case "$choice" in
    ""|later) return 0 ;;
    local)
      name="$SUITE_LOCAL_MODEL_NAME"
      if [[ -z "${CORE_LLM_MODEL:-}" || -z "${CORE_LLM_BASE:-}" ]]; then
        t core_provision.modell_unvollstaendig
        return 0
      fi
      # litellm addresses an OpenAI-compatible endpoint as 'openai/<model>'; the key is meaningless
      # locally, the OpenAI client just demands one. `data_location` is stated, not derived:
      # `host.docker.internal` carries dots and would count as external by its text — the
      # personal values of every call would then travel as placeholders to a model in the house.
      body="$(NAME="$name" CORE_LLM_MODEL="$CORE_LLM_MODEL" CORE_LLM_BASE="$CORE_LLM_BASE" python3 -c "
import json, os
print(json.dumps({'name': os.environ['NAME'], 'provider': 'litellm',
                  'litellm_model': 'openai/' + os.environ['CORE_LLM_MODEL'],
                  'api_base': os.environ['CORE_LLM_BASE'], 'api_key': 'local',
                  'data_location': 'local'}))")" ;;
    openai)
      name="${CORE_LLM_MODEL:-gpt-4o-mini}"
      # litellm in Core reads the key from OPENAI_API_KEY (Compose: CORE_OPENAI_API_KEY) —
      # it does not belong in the entry.
      body="$(NAME="$name" python3 -c "
import json, os
print(json.dumps({'name': os.environ['NAME'], 'provider': 'litellm', 'litellm_model': os.environ['NAME']}))")" ;;
    *)
      t core_provision.modell_wahl_unbekannt "$choice"
      return 0 ;;
  esac

  suite_core_admin GET /models
  if [[ "$SUITE_CORE_HTTP_STATUS" != "200" ]]; then
    t core_provision.modell_core_antwortet_nicht "$SUITE_CORE_HTTP_STATUS"
    return 0
  fi
  existing="$(printf '%s' "$SUITE_CORE_BODY" | WANT="$body" python3 -c "
import json, os, sys
want = json.loads(os.environ['WANT'])
rows = [r for r in json.load(sys.stdin) if r.get('name') == want['name']]
if rows:
    gleich = rows[0].get('litellm_model') == want['litellm_model'] and (rows[0].get('api_base') or None) == want.get('api_base')
    print('gleich' if gleich else 'anders')" 2>/dev/null)"
  case "$existing" in
    gleich) t core_provision.modell_bleibt "$name"; return 0 ;;
    anders) t core_provision.modell_weicht_ab "$name"; return 0 ;;
  esac

  suite_core_admin POST /models "$body"
  if [[ "$SUITE_CORE_HTTP_STATUS" != "201" ]]; then
    t core_provision.modell_fehlgeschlagen "$name" "$SUITE_CORE_HTTP_STATUS" "$(printf '%s' "$SUITE_CORE_BODY" | head -c 200)"
    return 0
  fi
  id="$(printf '%s' "$SUITE_CORE_BODY" | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])" 2>/dev/null)"
  t core_provision.modell_eingetragen "$name"

  # One real call: a model that is registered but does not answer is the usual first-day fault
  # (not pulled, server listens only on 127.0.0.1, wrong key). A local model loads its weights at
  # the first call — hence the generous time limit. A failed attempt is a finding, never an abort.
  SUITE_CORE_MAX_TIME=180 suite_core_admin POST "/models/$id/test"
  antwort="$(printf '%s' "$SUITE_CORE_BODY" | python3 -c "
import json, sys
r = json.load(sys.stdin)
print('ok' if r.get('ok') else str(r.get('error') or r)[:200])" 2>/dev/null)"
  if [[ "$SUITE_CORE_HTTP_STATUS" == "200" && "$antwort" == "ok" ]]; then
    t core_provision.modell_antwortet "$name"
  elif [[ "$choice" == "local" ]]; then
    t core_provision.modell_lokal_antwortet_nicht "$name" "${antwort:-HTTP $SUITE_CORE_HTTP_STATUS}" "$CORE_LLM_BASE"
  else
    t core_provision.modell_antwortet_nicht "$name" "${antwort:-HTTP $SUITE_CORE_HTTP_STATUS}"
  fi
  return 0
}

# Core's global budget after the daily limit stated at installation (APPS_AI_DAILY_TOKEN_LIMIT).
#
# The AI quota of Apps checks every call that goes through Apps. Core's own runs (agents on a
# schedule, councils, MCP accesses) do not pass that checkpoint; from the factory Core had no budget
# at all. Here the same limit is created as Core's global budget — only if Core has none yet: what a
# person has set stays. Without a limit, or with 0 (measure only), nothing happens.
suite_ensure_core_budget() {
  local limit="${APPS_AI_DAILY_TOKEN_LIMIT:-}" vorhanden
  [[ "$limit" =~ ^[0-9]+$ ]] || return 0
  (( 10#$limit > 0 )) || return 0
  limit="$((10#$limit))"
  suite_core_admin GET /budgets
  if [[ "$SUITE_CORE_HTTP_STATUS" != "200" ]]; then
    t core_provision.budget_core_antwortet_nicht "$SUITE_CORE_HTTP_STATUS"
    return 0
  fi
  vorhanden="$(printf '%s' "$SUITE_CORE_BODY" | python3 -c "
import json, sys
print('ja' if any(r.get('scope_type') == 'global' for r in json.load(sys.stdin)) else 'nein')" 2>/dev/null)"
  if [[ "$vorhanden" != "nein" ]]; then
    t core_provision.budget_bleibt
    return 0
  fi
  suite_core_admin POST /budgets "{\"scope_type\":\"global\",\"limit_tokens\":$limit,\"enforce\":true}"
  if [[ "$SUITE_CORE_HTTP_STATUS" == "201" ]]; then
    t core_provision.budget_angelegt "$limit"
  else
    t core_provision.budget_fehlgeschlagen "$SUITE_CORE_HTTP_STATUS" "$(printf '%s' "$SUITE_CORE_BODY" | head -c 200)"
  fi
  return 0
}
