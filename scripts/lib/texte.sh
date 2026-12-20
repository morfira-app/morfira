#!/usr/bin/env bash
# Morfira — what the operations scripts say, in German and English.
#
# WHY: Morfira is installed and run in German and in English. The scripts printed German only, so an
# English-speaking operator got an installer, an upgrade and a rollback in a language they do not read —
# exactly in the moments when a message matters most.
#
# The catalog: one file per script (or library) under scripts/lib/texte/, each entry
#     suite_text KEY "German" "English"
# Keys are `<script>.<name>`; texts are printf formats (`%s`, `%d`, `%%` for a percent sign, `\n` for a
# line break). German is the source; English follows docs/GLOSSARY.md. Both texts take the same
# placeholders in the same order (bash printf cannot reorder them).
#
# The lookup: `t KEY [ARG …]` prints the text in the language of the instance, followed by a line break
# (like `echo`). Inside `$(…)` the line break falls away. An unknown key prints the key itself — a script
# never fails on a missing text.
#
# The language (`suite_sprache`, decided once on the first lookup):
#   1. set explicitly (`suite_sprache_setzen`, e.g. install.sh --lang),
#   2. MORFIRA_LANG in the environment (one-off override for any script),
#   3. MORFIRA_DEFAULT_LOCALE — from the environment or from the .env (ENV_FILE, default .env),
#   4. an .env without the key: German (grandfathering — instances from before the choice were German),
#   5. no .env at all: English.
# install.sh and bootstrap.sh create the .env, so for them step 5 is replaced by the locale of the shell
# (`suite_sprache_aus_locale`: LC_ALL, LC_MESSAGES, LANG — de* → German, anything else → English).
#
# Guard: scripts/__tests__/texte.test.sh (root CI job `bundle`) — both languages per key, same
# placeholders, every used key exists, no German literals in the operator scripts outside the catalog.

# Sourced by several scripts and libraries of the same process: load the catalog once.
if [[ -z "${_SUITE_TEXTE_GELADEN:-}" ]]; then
  _SUITE_TEXTE_GELADEN=1
  declare -gA SUITE_TEXTE_DE=() SUITE_TEXTE_EN=()
  _SUITE_SPRACHE=""

  # suite_text KEY GERMAN ENGLISH — one catalog entry. A wrong number of arguments is recorded, not
  # fatal: the guard reports it, a running script keeps going.
  suite_text() {
    if (( $# != 3 )); then
      SUITE_TEXTE_FEHLER+=("${1:-?}: $# arguments instead of 3")
      return 0
    fi
    SUITE_TEXTE_DE["$1"]="$2"
    SUITE_TEXTE_EN["$1"]="$3"
  }
  SUITE_TEXTE_FEHLER=()

  _suite_texte_dir="$(dirname "${BASH_SOURCE[0]}")/texte"
  for _suite_texte_datei in "$_suite_texte_dir"/*.sh; do
    [[ -f "$_suite_texte_datei" ]] || continue
    # shellcheck disable=SC1090
    . "$_suite_texte_datei"
  done
  unset _suite_texte_dir _suite_texte_datei
fi

# suite_sprache_normieren VALUE — de | en for a language tag or locale (de, de-AT, de_DE.UTF-8, en_US …);
# empty for empty. Anything that is not German is English: these are the two languages of Morfira.
suite_sprache_normieren() {
  local v="${1,,}"
  case "$v" in
    "") printf '' ;;
    de | de[-_.@]*) printf 'de' ;;
    *) printf 'en' ;;
  esac
}

# suite_sprache_aus_locale — de | en from the locale of the shell (POSIX order: LC_ALL, LC_MESSAGES, LANG).
suite_sprache_aus_locale() {
  local loc="${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}"
  case "$loc" in
    de | de[-_.@]*) printf 'de' ;;
    *) printf 'en' ;;
  esac
}

# suite_region_aus_locale — the country of the shell locale (en_US.UTF-8 → US, de_AT@euro → AT); empty
# if the locale names none (C, POSIX, C.UTF-8) or no two-letter country.
suite_region_aus_locale() {
  local loc="${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" land
  [[ "$loc" == *_* ]] || return 0
  land="${loc#*_}"
  land="${land%%[.@]*}"
  [[ "$land" =~ ^[A-Za-z]{2}$ ]] && printf '%s' "${land^^}"
  return 0
}

# suite_env_schluessel_lesen FILE KEY — the value of KEY in the .env without executing the file (quotes
# removed); empty if the file or the key is missing. Enough for a language code; for everything else
# scripts load the .env with suite_load_env (scripts/lib/env-file.sh).
suite_env_schluessel_lesen() {
  local file="$1" key="$2" zeile wert=""
  [[ -f "$file" ]] || return 0
  zeile="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" 2>/dev/null | tail -1 || true)"
  [[ -n "$zeile" ]] || return 0
  wert="${zeile#*=}"
  wert="$(printf '%s' "$wert" | sed -E 's/[[:space:]]+#.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//')"
  wert="${wert#[\"\']}"
  wert="${wert%[\"\']}"
  printf '%s' "$wert"
}

# suite_sprache_setzen de|en|… — fixes the language for the rest of this process.
suite_sprache_setzen() {
  _SUITE_SPRACHE="$(suite_sprache_normieren "$1")"
}

# suite_sprache_bestimmen [ENV_FILE] — decides the language (order in the file header) unless it is set.
suite_sprache_bestimmen() {
  [[ -n "$_SUITE_SPRACHE" ]] && return 0
  local env_file="${1:-${ENV_FILE:-.env}}" wert
  if [[ -n "${MORFIRA_LANG:-}" ]]; then
    _SUITE_SPRACHE="$(suite_sprache_normieren "$MORFIRA_LANG")"
  elif [[ -n "${MORFIRA_DEFAULT_LOCALE:-}" ]]; then
    _SUITE_SPRACHE="$(suite_sprache_normieren "$MORFIRA_DEFAULT_LOCALE")"
  elif [[ -f "$env_file" ]]; then
    wert="$(suite_env_schluessel_lesen "$env_file" MORFIRA_DEFAULT_LOCALE)"
    _SUITE_SPRACHE="$(suite_sprache_normieren "${wert:-de}")"
  else
    _SUITE_SPRACHE="en"
  fi
}

# suite_bestaetigt ANSWER KEY — true if ANSWER is the confirmation word KEY of the current language, or
# its German word: an English prompt asks for "yes", and an "ja" piped in by an older script or a document
# still counts. KEY must also be shown with `t KEY` in the prompt (that is where the guard sees it used).
suite_bestaetigt() {
  local antwort="$1" key="$2"
  suite_sprache_bestimmen
  [[ -n "$antwort" ]] || return 1
  [[ "$antwort" == "${SUITE_TEXTE_DE[$key]-}" ]] && return 0
  [[ "$_SUITE_SPRACHE" == "en" && "$antwort" == "${SUITE_TEXTE_EN[$key]-}" ]]
}

# suite_sprache — prints de | en (decides it on first use).
suite_sprache() {
  suite_sprache_bestimmen
  printf '%s' "$_SUITE_SPRACHE"
}

# t KEY [ARG …] — the text in the language of the instance, formatted, with a line break.
t() {
  local key="$1" fmt rest anzahl
  shift
  suite_sprache_bestimmen
  if [[ "$_SUITE_SPRACHE" == "en" ]]; then
    fmt="${SUITE_TEXTE_EN[$key]-}"
  else
    fmt="${SUITE_TEXTE_DE[$key]-}"
  fi
  [[ -n "$fmt" ]] || fmt="${SUITE_TEXTE_DE[$key]-}"
  if [[ -z "$fmt" ]]; then
    printf '%s' "$key"
    (( $# > 0 )) && printf ' %s' "$@"
    printf '\n'
    return 0
  fi
  # As many arguments as placeholders: printf repeats the whole format for surplus arguments.
  rest="${fmt//%%/}"
  rest="${rest//[^%]/}"
  anzahl=${#rest}
  # shellcheck disable=SC2059 # the format comes from the catalog, not from input
  printf -- "$fmt\n" "${@:1:anzahl}"
}
