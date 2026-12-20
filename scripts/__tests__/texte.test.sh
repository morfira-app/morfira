#!/usr/bin/env bash
# Guard: the operations scripts speak German and English (scripts/lib/texte.sh).
#
# What relies on it:
#   • Every catalog entry has a German and an English text, and both take the same printf placeholders in
#     the same order — bash printf cannot reorder them, so a mismatch prints a value in the wrong place.
#   • Every key a script looks up (`t KEY`) exists, and every key in the catalog is used — a dead text is
#     a text nobody keeps up to date.
#   • No German text outside the catalog (ratchet, target 0): a message written straight into a script
#     reaches an English-speaking operator in German. Justified exceptions stand in AUSNAHMEN below.
#   • The language: install.sh --lang / MORFIRA_LANG / the shell locale, an .env without the key stays
#     German (grandfathering), no .env means English; install.sh writes MORFIRA_DEFAULT_LOCALE and
#     MORFIRA_REGION; upgrade.sh adds MORFIRA_DEFAULT_LOCALE=de to an older .env exactly once.
#
# Runs without Docker: the scripts get an imitation of docker in the PATH.
#
#   Usage: scripts/__tests__/texte.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      expected: $2"; echo "      got:      $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# The scripts this guard looks at: everything an operator or the CI runs, and the libraries they use.
SKRIPTE=(scripts/*.sh scripts/lib/*.sh scripts/db/*.sh)

echo "== Catalog =="
# shellcheck source=../lib/texte.sh
. scripts/lib/texte.sh
is "every entry has a key, a German and an English text" "${SUITE_TEXTE_FEHLER[*]:-}" ""

platzhalter() { # the conversions of a printf format, in order (%% is a literal percent sign)
  local rest="${1//%%/}" out=""
  while [[ "$rest" =~ %([-+\ #0]*[0-9]*(\.[0-9]+)?[a-zA-Z]) ]]; do
    out+="${BASH_REMATCH[1]} "
    rest="${rest#*"${BASH_REMATCH[0]}"}"
  done
  printf '%s' "$out"
}
fehlt_en=(); leer=(); ungleich=()
for key in "${!SUITE_TEXTE_DE[@]}"; do
  [[ -n "${SUITE_TEXTE_EN[$key]+x}" ]] || { fehlt_en+=("$key"); continue; }
  [[ -n "${SUITE_TEXTE_DE[$key]}" && -n "${SUITE_TEXTE_EN[$key]}" ]] || leer+=("$key")
  [[ "$(platzhalter "${SUITE_TEXTE_DE[$key]}")" == "$(platzhalter "${SUITE_TEXTE_EN[$key]}")" ]] || ungleich+=("$key")
done
is "every key exists in both languages" "${fehlt_en[*]:-}" ""
is "no empty text" "${leer[*]:-}" ""
is "same placeholders in the same order per key" "${ungleich[*]:-}" ""
is "the catalog is not empty" "$(( ${#SUITE_TEXTE_DE[@]} > 100 ))" "1"

doppelt="$(grep -hoE '^suite_text [^ ]+' scripts/lib/texte/*.sh | sort | uniq -d | tr '\n' ' ')"
is "no key is defined twice" "$doppelt" ""
schlecht="$(grep -hoE '^suite_text [^ ]+' scripts/lib/texte/*.sh | awk '{print $2}' | grep -vE '^[a-z0-9_-]+\.[a-z0-9_.-]+$' | tr '\n' ' ')"
is "keys have the form <script>.<name>" "$schlecht" ""
# The catalog is sourced: a $(…) or a backtick in it would run, an unescaped $NAME would be expanded.
gefahr="$(grep -nE '`|(^|[^\\])\$' scripts/lib/texte/*.sh | grep -vE ':[0-9]+:[[:space:]]*#' || true)"
is "the catalog contains no command substitution and no unescaped \$" "$gefahr" ""

echo "== Keys used by the scripts =="
# Every `t KEY` in code (comment lines skipped); a key must be literal so that this check can see it.
grep -nE '(^|[^A-Za-z0-9_])t [a-z0-9_-]+\.[a-z0-9_.-]+' "${SKRIPTE[@]}" 2>/dev/null \
  | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' \
  | grep -oE '(^|[^A-Za-z0-9_])t [a-z0-9_-]+\.[a-z0-9_.-]*[a-z0-9_]' | sed -E 's/^.?t //' | sort -u > "$TMP/benutzt"
unbekannt=()
while IFS= read -r key; do
  [[ -n "${SUITE_TEXTE_DE[$key]+x}" ]] || unbekannt+=("$key")
done < "$TMP/benutzt"
is "every key used in a script exists in the catalog" "${unbekannt[*]:-}" ""
ungenutzt=()
for key in "${!SUITE_TEXTE_DE[@]}"; do
  grep -qxF "$key" "$TMP/benutzt" || ungenutzt+=("$key")
done
is "every catalog key is used by a script" "$(printf '%s\n' "${ungenutzt[@]:-}" | sort | tr '\n' ' ' | sed 's/ *$//')" ""
dynamisch="$(grep -nE '(^|[^A-Za-z0-9_])t "?\$' "${SKRIPTE[@]}" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*#' || true)"
is "no script looks up a computed key" "$dynamisch" ""

echo "== No German text outside the catalog (ratchet) =="
# Justified exceptions: FILE<TAB>TEXT (a fixed string on the line)<TAB>reason. Keep this list short.
AUSNAHMEN=$(cat <<'LISTE'
scripts/aufbewahrung-aufheben.sh	betreiber:${USER:-unbekannt}	who lifted the lock, stored in the audit trail (data, read in the product)
LISTE
)
printf '%s\n' "$AUSNAHMEN" > "$TMP/ausnahmen"
cat > "$TMP/scan.py" <<'PY'
import re, sys

ausnahmen = []
for zeile in open(sys.argv[1], encoding="utf-8"):
    teile = zeile.rstrip("\n").split("\t")
    if len(teile) >= 2 and teile[0]:
        ausnahmen.append((teile[0], teile[1]))

# Words that occur in German sentences but not in English ones (and not in the identifiers the scripts
# print, such as service names). Umlauts and ß count on their own.
WOERTER = r"""nicht|und|oder|wird|werden|wurde|ist|sind|kein|keine|keinen|fehlt|fehlen|fehlgeschlagen|
gescheitert|scheiterte|bitte|für|über|auf|aus|nach|vor|bei|noch|schon|jetzt|erst|dann|wenn|weil|dass|
der|die|das|den|dem|des|ein|eine|einen|einem|einer|eines|mit|ohne|zum|zur|vom|im|ins|sich|nur|auch|
Abbruch|gefunden|gesetzt|läuft|gestartet|Datei|Verzeichnis|Sicherung|Fehler|erfolgreich|übersprungen|
abgeschlossen|eingerichtet|vorhanden|unbekannt|Unbekannt|unbekannte|Unbekannte|ungültig|Aufruf|Warte|warte|
Schlüssel|Dienst|Dienste|Neustart|Rechner|Wert|Werte|leer|bereits|wieder|neu|alte|alten|Rückweg|Bündel|
Instanz|Datenbank|Rolle|Rollen|Benutzer|Passwort|erzeugt|angelegt|gelöscht|geprüft|prüfen|Prüfung|
eingespielt|zurück|Stand|Version|fertig|Option|Argument|Ziel|Quelle|Pfad|Zeile|Ergebnis""".replace("\n", "")
# A word right after ".", "/" or "-" is part of a file name, path or option (.env.vor-umzug, /nach, --aus),
# not of a sentence.
DEUTSCH = re.compile(r"[äöüÄÖÜß]|(?<![./-])\b(?:%s)\b" % WOERTER)
# Not text either: catalog lookups (t rueckweg.auftrag_erledigt) and JSON field names ("neu":).
KEIN_TEXT = re.compile(r"\bt [a-z0-9_-]+\.[a-z0-9_.-]+|\\?\"[A-Za-z_]+\\?\":")
VARIABLE = re.compile(r"\$\{[^}]*\}|\$\([^)]*\)|\$[A-Za-z_][A-Za-z0-9_]*")
# ${NAME:?message} and ${NAME:-default} carry text: keep it, drop the name.
MIT_TEXT = re.compile(r"\$\{[A-Za-z_][A-Za-z0-9_]*:?[-?+=]([^}]*)\}")
STRING = re.compile(r'"((?:\\.|[^"\\])*)"|\'([^\']*)\'')
HEREDOC = re.compile(r"(?<!<)<<-?(?!<)\s*(['\"]?)([A-Za-z_][A-Za-z0-9_]*)\1")  # not a here-string (<<<)
FELD = re.compile(r"\{[^}]*\}")  # f-string fields in Python: names, not words

def deutsch(text, py=False):
    text = KEIN_TEXT.sub(" ", VARIABLE.sub(" ", MIT_TEXT.sub(r" \1 ", text)))
    if py:
        text = FELD.sub(" ", text)
    return DEUTSCH.search(text)

for datei in sys.argv[2:]:
    py = datei.endswith(".py")
    ende = None
    for n, zeile in enumerate(open(datei, encoding="utf-8"), 1):
        roh = zeile.rstrip("\n")
        if ende is not None:  # inside a heredoc: the body is text
            if roh.strip() == ende:
                ende = None
                continue
            koerper = roh.strip()
            if koerper.startswith(("#", "--")):
                continue
            treffer = deutsch(koerper)
        else:
            s = roh.strip()
            if not s or s.startswith("#"):
                continue
            if py and (s.startswith(('"""', "'''")) or s.startswith("#")):
                continue
            m = HEREDOC.search(roh)
            if m and not py:
                ende = m.group(2)
            code = roh.split(" # ")[0] if not py else roh.split("  # ")[0]
            treffer = None
            for teil in STRING.finditer(code):
                text = teil.group(1) if teil.group(1) is not None else teil.group(2)
                if deutsch(text, py):
                    treffer = True
                    break
        if treffer and not any(datei == d and muster in roh for d, muster in ausnahmen):
            print(f"{datei}:{n}: {roh.strip()[:140]}")
PY
python3 "$TMP/scan.py" "$TMP/ausnahmen" "${SKRIPTE[@]}" scripts/lib/*.py > "$TMP/deutsch"
anzahl=$(wc -l < "$TMP/deutsch")
if (( anzahl == 0 )); then
  ok "no German literal in the scripts outside the catalog"
else
  bad "no German literal in the scripts outside the catalog" "0 lines" "$anzahl lines"
  sed 's/^/      /' "$TMP/deutsch" | cat
fi
# Counter-check: the scanner sees German where scripts print, and leaves data and comments alone.
cat > "$TMP/probe.sh" <<'PROBE'
echo "✓ Sicherung fertig"
die "Die Datei fehlt"
read -r -p "Wirklich löschen? " a
: "${X:?X fehlt in der .env}"
cat <<TEXT
Bitte zuerst das Backup pruefen.
TEXT
echo "Backup complete: $ZIEL"
cp .env ".env.vor-umzug-$TS"
t upgrade.fertig "$V"
printf '{"neu":%s}' "$n"
# Ein Kommentar ist kein Text für den Betreiber.
PROBE
is "counter-check: German messages found, data and comments left alone" \
  "$(python3 "$TMP/scan.py" /dev/null "$TMP/probe.sh" | cut -d: -f2 | tr '\n' ' ')" "1 2 3 4 6 "

# Every exception still matches a line — an exception without a reason to exist hides the next one.
while IFS=$'\t' read -r datei muster _grund; do
  [[ -n "$datei" ]] || continue
  grep -qF -- "$muster" "$datei" && ok "exception still needed: $datei" || bad "exception still needed: $datei" "a line with '$muster'" "none"
done < "$TMP/ausnahmen"

echo "== Language of a script =="
sprache_mit() { # sprache_mit ENVFILE-CONTENT|- [VAR=VALUE …] — the language a script would speak
  local inhalt="$1"; shift
  local datei="$TMP/sprache.env"
  rm -f "$datei"
  [[ "$inhalt" == "-" ]] || printf '%s\n' "$inhalt" > "$datei"
  env -u MORFIRA_LANG -u MORFIRA_DEFAULT_LOCALE "$@" ENV_FILE="$datei" \
    bash -c '. scripts/lib/texte.sh; suite_sprache'
}
is "no .env: English"                              "$(sprache_mit -)" "en"
is "an .env without the key: German (grandfathering)" "$(sprache_mit 'DB_USER=morfira')" "de"
is "MORFIRA_DEFAULT_LOCALE=en in the .env"         "$(sprache_mit 'MORFIRA_DEFAULT_LOCALE=en')" "en"
is "… also quoted and with a comment"              "$(sprache_mit "MORFIRA_DEFAULT_LOCALE='en' # chosen")" "en"
is "an empty key counts as missing: German"        "$(sprache_mit 'MORFIRA_DEFAULT_LOCALE=')" "de"
is "MORFIRA_LANG overrides the .env"               "$(sprache_mit 'MORFIRA_DEFAULT_LOCALE=de' MORFIRA_LANG=en)" "en"
is "an unsupported language falls back to English" "$(sprache_mit 'MORFIRA_DEFAULT_LOCALE=fr')" "en"
is "the shell locale does not decide for an existing instance" \
  "$(sprache_mit 'DB_USER=morfira' LANG=en_US.UTF-8 LC_ALL= LC_MESSAGES=)" "de"
is "lookup in English"  "$(MORFIRA_LANG=en bash -c '. scripts/lib/texte.sh; t upgrade.env_fehlt .env')" "✗ .env is missing — no running bundle."
is "lookup in German"   "$(MORFIRA_LANG=de bash -c '. scripts/lib/texte.sh; t upgrade.env_fehlt .env')" "✗ .env fehlt — kein laufendes Bündel."
is "surplus arguments do not repeat the text" \
  "$(MORFIRA_LANG=en bash -c '. scripts/lib/texte.sh; t upgrade.env_fehlt a b c' | wc -l)" "1"
bestaetigt() { # bestaetigt LANG ANSWER KEY — "ok" or "no"
  MORFIRA_LANG="$1" bash -c '. scripts/lib/texte.sh; suite_bestaetigt "$1" "$2" && echo ok || echo no' _ "$2" "$3"
}
is "English prompt: switch / umstellen confirm"    "$(bestaetigt en switch db_rollen_umstellen.wort)/$(bestaetigt en umstellen db_rollen_umstellen.wort)" "ok/ok"
is "English prompt: anything else cancels"         "$(bestaetigt en no db_rollen_umstellen.wort)/$(bestaetigt en '' db_rollen_umstellen.wort)" "no/no"
is "German prompt: umstellen confirms, switch does not" \
  "$(bestaetigt de umstellen db_rollen_umstellen.wort)/$(bestaetigt de switch db_rollen_umstellen.wort)" "ok/no"
is "the English prompt names the English word"     "$(MORFIRA_LANG=en bash -c '. scripts/lib/texte.sh; t db_rollen_umstellen.frage "$(t db_rollen_umstellen.wort)"')" "Continue? Type 'switch':"
is "an unknown key prints itself" "$(bash -c '. scripts/lib/texte.sh; t gibt.es_nicht x')" "gibt.es_nicht x"

echo "== install.sh: language and region =="
installiere() { # installiere NAME [VAR=VALUE …] -- [ARG …] — install.sh without Docker into $TMP/NAME.env
  local name="$1"; shift
  local vars=()
  while (( $# > 0 )) && [[ "$1" != "--" ]]; do vars+=("$1"); shift; done
  [[ "${1:-}" == "--" ]] && shift
  rm -f "$TMP/$name.env"
  env -u MORFIRA_LANG -u MORFIRA_REGION -u MORFIRA_DEFAULT_LOCALE -u LC_ALL -u LC_MESSAGES -u APPS_AUTH_PROVIDER \
    INSTALL_NONINTERACTIVE=1 APPS_CORS_ORIGIN=https://morfira.test LLM_CHOICE=later CORE_EMBEDDER=later \
    INSTALL_SKIP_UP=1 ENV_FILE="$TMP/$name.env" "${vars[@]}" scripts/install.sh "$@" > "$TMP/$name.out" 2>&1 < /dev/null
}
wert() { grep -E "^$2=" "$TMP/$1.env" 2>/dev/null | head -1 | cut -d= -f2-; }
installiere en LANG=de_DE.UTF-8 -- --lang en
is "--lang en: exit 0"                   "$?" "0"
is "… writes MORFIRA_DEFAULT_LOCALE=en"  "$(wert en MORFIRA_DEFAULT_LOCALE)" "en"
is "… region from the locale (de_DE → DE)" "$(wert en MORFIRA_REGION)" "DE"
grep -q '^Language: English' "$TMP/en.out"
is "… names the language first, in English" "$?" "0"
grep -q 'created (secrets generated)' "$TMP/en.out"
is "… and speaks English"                "$?" "0"
installiere de LANG=en_US.UTF-8 -- --lang=de
is "--lang=de over an English locale"    "$(wert de MORFIRA_DEFAULT_LOCALE)" "de"
is "… region US from en_US"              "$(wert de MORFIRA_REGION)" "US"
grep -q 'erzeugt (Secrets generiert)' "$TMP/de.out"
is "… and speaks German"                 "$?" "0"
installiere envlang LANG=de_DE.UTF-8 MORFIRA_LANG=en
is "MORFIRA_LANG=en"                     "$(wert envlang MORFIRA_DEFAULT_LOCALE)" "en"
installiere loc_de LANG=de_AT.UTF-8
is "LANG=de_AT: German"                  "$(wert loc_de MORFIRA_DEFAULT_LOCALE)" "de"
is "… region AT"                         "$(wert loc_de MORFIRA_REGION)" "AT"
installiere loc_en LANG=en_GB.UTF-8
is "LANG=en_GB: English, region GB"      "$(wert loc_en MORFIRA_DEFAULT_LOCALE)/$(wert loc_en MORFIRA_REGION)" "en/GB"
installiere loc_fr LANG=fr_FR.UTF-8
is "LANG=fr_FR: English, region FR"      "$(wert loc_fr MORFIRA_DEFAULT_LOCALE)/$(wert loc_fr MORFIRA_REGION)" "en/FR"
installiere loc_c LANG=C.UTF-8
is "LANG=C: English, region empty (= DE)" "$(wert loc_c MORFIRA_DEFAULT_LOCALE)/$(wert loc_c MORFIRA_REGION)" "en/"
installiere loc_de_ohne LANG=de
is "LANG=de without a country: region DE" "$(wert loc_de_ohne MORFIRA_REGION)" "DE"
installiere lc_all LANG=de_DE.UTF-8 LC_ALL=en_US.UTF-8
is "LC_ALL wins over LANG"               "$(wert lc_all MORFIRA_DEFAULT_LOCALE)/$(wert lc_all MORFIRA_REGION)" "en/US"
installiere region LANG=en_US.UTF-8 -- --region at
is "--region at → AT"                    "$(wert region MORFIRA_REGION)" "AT"
installiere region_env LANG=en_US.UTF-8 MORFIRA_REGION=ch
is "MORFIRA_REGION=ch → CH"              "$(wert region_env MORFIRA_REGION)" "CH"
installiere falsch_lang -- --lang fr
is "--lang fr: abort"                    "$?" "1"
[[ -f "$TMP/falsch_lang.env" ]]
is "… without an .env"                   "$?" "1"
installiere falsch_region -- --region USA
is "--region USA: abort"                 "$?" "1"
installiere falsch_option -- --sprache de
is "unknown option: abort"               "$?" "1"
installiere fehlender_wert -- --lang
is "--lang without a value: abort"       "$?" "1"

echo "== upgrade.sh: grandfathering of the language =="
# A copy of the scripts, so that upgrade.sh works on its own .env. An unknown argument ends it right
# after the .env is loaded — after the addition, before anything touches Docker.
KOPIE="$TMP/suite"; mkdir -p "$KOPIE" "$TMP/bin"
cp -r scripts "$KOPIE/"
printf '#!/usr/bin/env bash\nexit 0\n' > "$TMP/bin/docker"; chmod +x "$TMP/bin/docker"
upgrade_lauf() { (cd "$KOPIE" && env -u MORFIRA_LANG -u MORFIRA_DEFAULT_LOCALE PATH="$TMP/bin:$PATH" scripts/upgrade.sh --test-ende 2>&1); }
printf 'DB_USER=morfira\nDB_NAME=morfira\n' > "$KOPIE/.env"
erste="$(upgrade_lauf)"
is "an .env without the key gets MORFIRA_DEFAULT_LOCALE=de" "$(grep -c '^MORFIRA_DEFAULT_LOCALE=de$' "$KOPIE/.env")" "1"
[[ "$erste" == *"MORFIRA_DEFAULT_LOCALE=de"*"nachgetragen"* ]]
is "… and says so (in German)"           "$?" "0"
zweite="$(upgrade_lauf)"
is "a second run adds nothing"           "$(grep -c '^MORFIRA_DEFAULT_LOCALE=' "$KOPIE/.env")" "1"
[[ "$zweite" != *"nachgetragen"* ]]
is "… and says nothing about it"         "$?" "0"
grep -q '^# ' "$KOPIE/.env"
is "the addition carries a comment"      "$?" "0"
( cd "$KOPIE" && . scripts/lib/env-file.sh && suite_load_env .env ) > /dev/null 2>&1
is "the .env still loads"                "$?" "0"
printf 'DB_USER=morfira\nMORFIRA_DEFAULT_LOCALE=en\n' > "$KOPIE/.env"
englisch="$(upgrade_lauf)"
is "an English instance stays English"   "$(grep '^MORFIRA_DEFAULT_LOCALE=' "$KOPIE/.env")" "MORFIRA_DEFAULT_LOCALE=en"
[[ "$englisch" == *"Unknown argument: --test-ende"* ]]
is "… and upgrade.sh speaks English"     "$?" "0"

cd "$ROOT"
echo
echo "texte: $PASS/$TOTAL"
[[ "$PASS" == "$TOTAL" ]]
