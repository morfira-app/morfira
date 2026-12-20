#!/usr/bin/env bash
# Guard: the update report of the host (Apps ADR 0378) tells the operations check what it cannot see from the
# container — how many changes the update source has beyond the running state, and whether the
# operating system needs security updates or a restart.
#
# Promised: the report is valid JSON (also with quotation marks in subject lines); what is installed
# is what runs in the container; a failed fetch or an unknown state is reported as an error of the
# Morfira part, the operating-system situation nevertheless; without apps-backend nothing is written.
# Checked with a real throwaway repository including remote and dummies for docker/apt.
#
#   Usage: scripts/__tests__/meldung-updates.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
QUELLE="$(pwd)"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; [[ -n "${2:-}" ]] && echo "      $2"; }

echo "== meldung-updates =="

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

# --- Dummies -----------------------------------------------------------------------------------
cat > "$TMP/bin/docker" <<'ATTRAPPE'
#!/usr/bin/env bash
case "$1" in
  ps) printf '%s' "${APPS_KANDIDAT:-}" ;;
  version) echo "29.9.2" ;;
  exec)
    [[ "$*" == *printenv\ SUITE_VERSION* ]] && echo "${LAUFENDE_VERSION:-}"
    [[ "$*" == *meldungen* ]] && cat > "$MELDUNG"
    ;;
esac
exit 0
ATTRAPPE
cat > "$TMP/bin/apt" <<'ATTRAPPE'
#!/usr/bin/env bash
echo "Listing..."
printf '%s' "${APT_LISTE:-}"
ATTRAPPE
cat > "$TMP/bin/apt-config" <<'ATTRAPPE'
#!/usr/bin/env bash
echo "APT::Periodic::Unattended-Upgrade \"${AUTO:-1}\";"
ATTRAPPE
cat > "$TMP/bin/dpkg-query" <<'ATTRAPPE'
#!/usr/bin/env bash
printf 'install ok installed'
ATTRAPPE
chmod +x "$TMP/bin/"*

# --- Throwaway repository: source (bare) + checkout with the scripts ----------------------------
git init -q --bare "$TMP/quelle.git"
git init -q -b master "$TMP/suite"
mkdir -p "$TMP/suite/scripts/lib"
cp "$QUELLE/scripts/meldung-updates.sh" "$TMP/suite/scripts/"
cp "$QUELLE/scripts/lib/host-meldung.sh" "$QUELLE/scripts/lib/texte.sh" "$TMP/suite/scripts/lib/"
cp -r "$QUELLE/scripts/lib/texte" "$TMP/suite/scripts/lib/"
commit() { git -C "$TMP/suite" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "$1"; }
git -C "$TMP/suite" add -A && commit "Basis"
INSTALLIERT="$(git -C "$TMP/suite" rev-parse --short=8 HEAD)"
git -C "$TMP/suite" remote add origin "$TMP/quelle.git"
git -C "$TMP/suite" push -q origin master
# Two newer changes land only in the source — the checkout knows them only after the fetch.
git clone -q "$TMP/quelle.git" "$TMP/andere"
git -C "$TMP/andere" -c user.name=t -c user.email=t@t commit -q --allow-empty -m 'Neu: „Zitat“ mit "Anführung" und \ Backslash'
git -C "$TMP/andere" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "Neu: Betriebs-Check Phase 2"
git -C "$TMP/andere" push -q origin master

LISTE=$'cloud-init/noble-updates 26.2 all [upgradable from: 26.1]\nopenssl/noble-updates,noble-security 3.0.13 amd64 [upgradable from: 3.0.12]\ncode/stable 1.144 amd64 [upgradable from: 1.143]\n'
touch "$TMP/reboot" "$TMP/stempel"

# lauf [VAR=value …] — output to $TMP/out, exit code to $TMP/exit, report to $TMP/meldung
# The checkout has no .env, so the script would speak English; the assertions read the German texts.
lauf() {
  rm -f "$TMP/meldung"
  env MORFIRA_LANG=de PATH="$TMP/bin:$PATH" MELDUNG="$TMP/meldung" APPS_KANDIDAT=morfira-apps-backend-1 \
    LAUFENDE_VERSION="$INSTALLIERT" APT_LISTE="$LISTE" REBOOT_DATEI="$TMP/reboot" \
    APT_STEMPEL="$TMP/stempel" OS_RELEASE=/dev/null "$@" \
    "$TMP/suite/scripts/meldung-updates.sh" > "$TMP/out" 2>&1
  echo $? > "$TMP/exit"
}
# feld <python expression on m> — reads the report as JSON; empty if it is none
feld() { python3 -c "import json,sys; m=json.load(open(sys.argv[1])); print($1)" "$TMP/meldung" 2>/dev/null; }

# --- 1) Normal case ----------------------------------------------------------------------------
lauf
if [[ "$(cat "$TMP/exit")" == 0 ]] && [[ "$(feld "m['job'], m['ok']")" == "updates True" ]]; then
  ok "meldet gültiges JSON als Job updates (auch mit Anführungszeichen im Betreff)"
else
  bad "keine gültige Meldung" "$(cat "$TMP/out"; cat "$TMP/meldung" 2>/dev/null)"
fi
[[ "$(feld "m['werte']['morfira']['installiert'], m['werte']['morfira']['neu']")" == "$INSTALLIERT 2" ]] \
  && ok "installiert ist der laufende Stand, zwei neuere Änderungen nach dem Fetch" \
  || bad "Morfira-Teil falsch" "$(feld "m['werte']['morfira']")"
[[ "$(feld "len(m['werte']['morfira']['betreffe']), m['werte']['morfira']['datum'][:2]")" == "2 20" ]] \
  && ok "nennt die Betreffzeilen und das Datum des installierten Stands" \
  || bad "Betreffe/Datum fehlen" "$(feld "m['werte']['morfira']")"
[[ "$(feld "m['werte']['system']['updates'], m['werte']['system']['sicherheit'], m['werte']['system']['neustart'], m['werte']['system']['autoupdates']")" == "3 1 True True" ]] \
  && ok "zählt Aktualisierungen, Sicherheitsupdates, Neustart-Bedarf und Autoupdates" \
  || bad "Betriebssystem-Teil falsch" "$(feld "m['werte']['system']")"
[[ "$(feld "m['werte']['docker']")" == "29.9.2" ]] && ok "nennt die Docker-Version" \
  || bad "Docker-Version fehlt" "$(feld "m['werte']")"

# --- 2) Fetch fails: Morfira part with error, operating system nevertheless --------------------
git -C "$TMP/suite" remote set-url origin "$TMP/gibt-es-nicht.git"
lauf
if [[ "$(feld "'git fetch' in m['werte']['morfira']['fehler'], m['werte']['system']['updates']")" == "True 3" ]]; then
  ok "ein gescheiterter Fetch ist ein Fehler des Morfira-Teils, die Systemlage bleibt"
else
  bad "Fetch-Fehler nicht gemeldet" "$(cat "$TMP/meldung" 2>/dev/null; cat "$TMP/out")"
fi
git -C "$TMP/suite" remote set-url origin "$TMP/quelle.git"

# --- 3) Unknown running state ------------------------------------------------------------------
lauf LAUFENDE_VERSION=deadbeef
[[ "$(feld "'unbekannt' in m['werte']['morfira']['fehler']")" == "True" ]] \
  && ok "ein Stand, den die Quelle nicht kennt, wird benannt statt geraten" \
  || bad "unbekannter Stand nicht gemeldet" "$(cat "$TMP/meldung" 2>/dev/null)"
lauf LAUFENDE_VERSION=deadbeef MORFIRA_LANG=en
[[ "$(feld "'unknown in the update source' in m['werte']['morfira']['fehler']")" == "True" ]] \
  && ok "an English instance gets the report in English" \
  || bad "report not in English" "$(cat "$TMP/meldung" 2>/dev/null)"
lauf LAUFENDE_VERSION=dev
[[ "$(feld "'SUITE_VERSION' in m['werte']['morfira']['fehler']")" == "True" ]] \
  && ok "ohne Versionsstempel (dev) wird nichts verglichen" \
  || bad "dev nicht abgefangen" "$(cat "$TMP/meldung" 2>/dev/null)"

# --- 4) Without security updates, without restart, auto-updates off ----------------------------
rm -f "$TMP/reboot"
lauf APT_LISTE=$'code/stable 1.144 amd64 [upgradable from: 1.143]\n' AUTO=0
[[ "$(feld "m['werte']['system']['updates'], m['werte']['system']['sicherheit'], m['werte']['system']['neustart'], m['werte']['system']['autoupdates']")" == "1 0 False False" ]] \
  && ok "ohne Sicherheitsupdates/Neustart, abgeschaltete Autoupdates werden erkannt" \
  || bad "Systemlage falsch" "$(feld "m['werte']['system']")"

# --- 5) Without apps-backend: write nothing, do not fail ---------------------------------------
lauf APPS_KANDIDAT=
if [[ "$(cat "$TMP/exit")" == 0 && ! -e "$TMP/meldung" ]] && grep -q 'kein apps-backend' "$TMP/out"; then
  ok "ohne apps-backend wird nichts geschrieben und das gesagt"
else
  bad "ohne apps-backend falsch behandelt" "$(cat "$TMP/out")"
fi

echo "== $PASS/$TOTAL =="
[[ "$PASS" == "$TOTAL" ]]
