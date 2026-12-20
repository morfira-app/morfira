#!/usr/bin/env bash
# Morfira — read and write the `.env` without executing it.
#
# WHY: The scripts loaded the `.env` with `set -a; . ./.env` — so the file ran as shell code.
# A value with `$(…)`, backticks or `;` executed a command on the next upgrade, one with
# spaces (`OIDC_SCOPES=openid profile email`) broke the loading, and `scripts/install.sh`
# wrote input such as the OIDC client secret into it unquoted. The `.env` is configuration, not a
# program; and Docker Compose reads it as data anyway (`--env-file`).
#
# Reading (`suite_load_env`): line by line, `NAME=value`, optionally with `export ` in front. Values in
# single quotes count literally, in double quotes with `\"`/`\\`; without quotes
# up to a ` #` comment. **References (`$NAME`) are not resolved — they abort.** The
# shell would have resolved them, and so would Compose; silently loading a different value than before would be
# worse than a named error. Anything that is not an assignment aborts as well.
#
# Writing (`suite_env_value`): values made of safe characters stay unquoted as before — all
# generated keys, URLs, names. Everything else goes into single quotes, which Compose takes
# literally like the shell. A value with `'` or a line break cannot be stored safely this way;
# it is rejected instead of bent.
#
# Adding (`suite_env_nachtragen`): a key that an older .env lacks is appended once, with a comment —
# never overwritten (upgrade.sh, grandfathering of the language).
#
# Guard: scripts/__tests__/env-file.test.sh (root CI job `bundle`).

# shellcheck source=texte.sh
. "$(dirname "${BASH_SOURCE[0]}")/texte.sh"

# suite_load_env FILE — exports every assignment; returns 1 with the line number for anything else.
suite_load_env() {
  local file="$1" line key value rest n=0
  [[ -f "$file" ]] || { t env_file.fehlt "$file" >&2; return 1; }
  while IFS= read -r line || [[ -n "$line" ]]; do
    n=$((n + 1))
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*(#.*)?$ ]] && continue
    if [[ ! "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      t env_file.keine_zuweisung "$file" "$n" >&2
      return 1
    fi
    key="${BASH_REMATCH[2]}"
    value="${BASH_REMATCH[3]}"
    case "$value" in
      \'*)
        if [[ ! "$value" =~ ^\'([^\']*)\'([[:space:]]+#.*)?[[:space:]]*$ ]]; then
          t env_file.einfach_offen "$file" "$n" "$key" >&2
          return 1
        fi
        value="${BASH_REMATCH[1]}"
        ;;
      \"*)
        if [[ ! "$value" =~ ^\"((\\.|[^\"\\])*)\"([[:space:]]+#.*)?[[:space:]]*$ ]]; then
          t env_file.doppelt_offen "$file" "$n" "$key" >&2
          return 1
        fi
        rest="${BASH_REMATCH[1]}"
        if [[ "$rest" =~ (^|[^\\])\$ ]]; then
          t env_file.verweis "$file" "$n" "$key" >&2
          return 1
        fi
        value=""
        while [[ -n "$rest" ]]; do
          if [[ "${rest:0:1}" == "\\" && ${#rest} -ge 2 ]]; then
            value+="${rest:1:1}"
            rest="${rest:2}"
          else
            value+="${rest:0:1}"
            rest="${rest:1}"
          fi
        done
        ;;
      *)
        # Without quotes: a comment starts only after whitespace (as in Compose).
        value="$(printf '%s' "$value" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+#.*$//; s/[[:space:]]+$//')"
        if [[ "$value" == *'$'* ]]; then
          t env_file.verweis "$file" "$n" "$key" >&2
          return 1
        fi
        ;;
    esac
    export "$key=$value"
  done < "$file"
}

# suite_env_value VALUE — prints the value the way it belongs behind `NAME=` in the .env.
suite_env_value() {
  local value="$1"
  if [[ "$value" =~ ^[A-Za-z0-9_./:@+,=%-]*$ ]]; then
    printf '%s' "$value"
  elif [[ "$value" == *"'"* || "$value" == *$'\n'* || "$value" == *$'\r'* ]]; then
    t env_file.wert_unsicher >&2
    return 1
  else
    printf "'%s'" "$value"
  fi
}

# suite_env_nachtragen FILE KEY VALUE COMMENT — appends `# COMMENT` and KEY=VALUE if the file has no
# assignment of KEY (an empty one counts as set: the operator wrote it). Returns 0 if it appended, 1 if
# the key was already there, 2 if the value cannot be stored. Idempotent by construction.
suite_env_nachtragen() {
  local file="$1" key="$2" value="$3" comment="$4" rendered
  grep -qE "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" && return 1
  rendered="$(suite_env_value "$value")" || return 2
  printf '\n# %s\n%s=%s\n' "$comment" "$key" "$rendered" >> "$file"
}
