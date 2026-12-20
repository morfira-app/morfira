#!/usr/bin/env bash
# Guard: the nightly Synology backup finds the DB container itself and always keeps the newest
# dumps.
#
# Hard-wired to `morfira-db-dev`, it failed every night for almost three months after 2026-08-10
# without anyone noticing; the first successful run after that deleted all older backups by the age rule.
# It is checked with a dummy `docker` and a throwaway target directory.
#
#   Usage: scripts/__tests__/backup-db-synology.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; [[ -n "${2:-}" ]] && echo "      $2"; }

echo "== backup-db-synology =="

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"
cat > "$TMP/bin/docker" <<'ATTRAPPE'
#!/usr/bin/env bash
echo "$*" >> "$DOCKER_LOG"
case "$1" in
  ps)
    if [[ "$*" == *service=apps-backend* ]]; then printf '%s' "${APPS_KANDIDAT:-}"
    else printf '%s' "${DB_KANDIDATEN:-}"; fi
    ;;
  exec)
    [[ "$*" == *pg_dump* ]] && echo "DUMP"
    [[ "$*" == *pg_restore* ]] && { cat > /dev/null; [[ -n "${RESTORE_SCHEITERT:-}" ]] && exit 1; }
    [[ "$*" == *meldungen* ]] && cat > "$MELDUNG"
    ;;
esac
exit 0
ATTRAPPE
chmod +x "$TMP/bin/docker"

# lauf <target directory> [VAR=value …] — output to $TMP/out, exit code to $TMP/exit
lauf() {
  local ziel="$1"; shift
  : > "$TMP/log"
  rm -f "$TMP/meldung"
  # The checks read the German texts; MORFIRA_LANG pins them (the repo has no .env to decide it).
  env PATH="$TMP/bin:$PATH" DOCKER_LOG="$TMP/log" MELDUNG="$TMP/meldung" BACKUP_DIR="$ziel" MORFIRA_LANG=de "$@" \
    scripts/backup-db-synology.sh > "$TMP/out" 2>&1
  echo $? > "$TMP/exit"
}

# --- 1) A running DB container is found and used ---
lauf "$TMP/z1" DB_KANDIDATEN=$'morfira-db\n'
if [[ "$(cat "$TMP/exit")" == 0 ]] && grep -q '^exec morfira-db pg_dump' "$TMP/log"; then
  ok "nimmt den einen laufenden Container des Dienstes db"
else
  bad "Container nicht gefunden oder nicht benutzt" "$(cat "$TMP/out")"
fi
grep -q 'label=com.docker.compose.service=db' "$TMP/log" && ok "sucht über das Compose-Label des Dienstes db" \
  || bad "sucht nicht über das Compose-Label" "$(cat "$TMP/log")"

# --- 2) No container: error instead of silent success ---
lauf "$TMP/z2" DB_KANDIDATEN=
if [[ "$(cat "$TMP/exit")" != 0 ]] && grep -q 'kein laufender DB-Container' "$TMP/out"; then
  ok "ohne laufenden DB-Container scheitert es mit Meldung"
else
  bad "ohne Container kein Fehler" "$(cat "$TMP/out")"
fi

# --- 3) Several containers: do not guess ---
lauf "$TMP/z3" DB_KANDIDATEN=$'morfira-db\nv1alt-db-1\n'
if [[ "$(cat "$TMP/exit")" != 0 ]] && grep -q 'morfira-db,v1alt-db-1' "$TMP/out" && ! grep -q pg_dump "$TMP/log"; then
  ok "bei mehreren DB-Containern scheitert es und nennt beide"
else
  bad "bei mehreren Containern geraten" "$(cat "$TMP/out")"
fi

# --- 4) DB_CONTAINER set: applies without a search ---
lauf "$TMP/z4" DB_CONTAINER=fest-db DB_KANDIDATEN=$'anders-db\n'
if grep -q '^exec fest-db pg_dump' "$TMP/log" && ! grep -q 'service=db' "$TMP/log"; then
  ok "ein gesetztes DB_CONTAINER gilt und es wird nicht gesucht"
else
  bad "DB_CONTAINER übergangen" "$(cat "$TMP/log")"
fi

# --- 5) Rotation: the newest stay, even if they are old ---
mkdir -p "$TMP/z5"
for i in $(seq -w 1 10); do touch -d "$((40 + 10#$i)) days ago" "$TMP/z5/morfira-alt-$i.dump"; done
lauf "$TMP/z5" DB_KANDIDATEN=$'morfira-db\n' KEEP_MIN=7 RETENTION_DAYS=14
bestand="$(ls -1 "$TMP/z5"/*.dump | wc -l)"
if [[ "$bestand" == 7 ]] && [[ -e "$TMP/z5/morfira-alt-01.dump" ]] && [[ ! -e "$TMP/z5/morfira-alt-07.dump" ]]; then
  ok "nach langer Lücke bleiben der neue und die sechs jüngsten alten Dumps"
else
  bad "Rotation falsch: $bestand Dumps" "$(ls -1t "$TMP/z5")"
fi

mkdir -p "$TMP/z6"
for i in 1 2 3; do touch -d "60 days ago" "$TMP/z6/morfira-alt-$i.dump"; done
lauf "$TMP/z6" DB_KANDIDATEN=$'morfira-db\n' KEEP_MIN=7 RETENTION_DAYS=14
[[ "$(ls -1 "$TMP/z6"/*.dump | wc -l)" == 4 ]] && ok "unter KEEP_MIN wird nichts gelöscht" \
  || bad "unter KEEP_MIN gelöscht" "$(ls -1 "$TMP/z6")"

mkdir -p "$TMP/z7"
for i in $(seq -w 1 9); do touch -d "$i days ago" "$TMP/z7/morfira-jung-$i.dump"; done
lauf "$TMP/z7" DB_KANDIDATEN=$'morfira-db\n' KEEP_MIN=3 RETENTION_DAYS=14
[[ "$(ls -1 "$TMP/z7"/*.dump | wc -l)" == 10 ]] && ok "innerhalb der Aufbewahrung bleibt alles" \
  || bad "junge Dumps gelöscht" "$(ls -1 "$TMP/z7")"

# --- 8) Report back to Morfira (Apps ADR 0377): success and failure, without disturbing the backup ---
lauf "$TMP/z8" DB_KANDIDATEN=$'morfira-db\n' APPS_KANDIDAT=$'morfira-apps-backend-1\n'
if [[ "$(cat "$TMP/exit")" == 0 ]] && grep -q '^exec -i morfira-apps-backend-1 sh -c' "$TMP/log" \
  && grep -q '"job":"sicherung-extern","ok":true' "$TMP/meldung" 2>/dev/null \
  && python3 -c 'import json,sys; json.load(open(sys.argv[1]))' "$TMP/meldung"; then
  ok "ein gelungener Lauf meldet ok:true als gültiges JSON an den apps-backend-Container"
else
  bad "Erfolgsmeldung fehlt oder ist kein JSON" "$(cat "$TMP/log"; cat "$TMP/meldung" 2>/dev/null)"
fi

lauf "$TMP/z9" DB_KANDIDATEN= APPS_KANDIDAT=$'morfira-apps-backend-1\n'
if [[ "$(cat "$TMP/exit")" != 0 ]] && grep -q '"ok":false' "$TMP/meldung" 2>/dev/null \
  && grep -q 'kein laufender DB-Container' "$TMP/meldung"; then
  ok "ein gescheiterter Lauf meldet ok:false mit Grund und scheitert weiter"
else
  bad "Fehlschlag nicht gemeldet" "$(cat "$TMP/out"; cat "$TMP/meldung" 2>/dev/null)"
fi

lauf "$TMP/z10" DB_KANDIDATEN=$'morfira-db\n' APPS_KANDIDAT=$'morfira-apps-backend-1\n' RESTORE_SCHEITERT=1
grep -q '"ok":false' "$TMP/meldung" 2>/dev/null && grep -q 'pg_restore' "$TMP/meldung" \
  && ok "ein ungeprüfter Dump zählt als Fehlschlag" \
  || bad "unlesbarer Dump als Erfolg gemeldet" "$(cat "$TMP/meldung" 2>/dev/null)"

lauf "$TMP/z11" DB_KANDIDATEN=$'morfira-db\n' APPS_KANDIDAT=
if [[ "$(cat "$TMP/exit")" == 0 ]] && grep -q 'nicht an Morfira gemeldet' "$TMP/out"; then
  ok "ohne apps-backend läuft die Sicherung trotzdem und sagt, dass nichts gemeldet wurde"
else
  bad "ohne apps-backend gescheitert oder stumm" "$(cat "$TMP/out")"
fi

lauf "$TMP/z12" DB_KANDIDATEN=$'morfira-db\n' APPS_KANDIDAT=$'x\n' MELDEN=0
! grep -q 'meldungen' "$TMP/log" && ok "MELDEN=0 schaltet die Rückmeldung ab" \
  || bad "trotz MELDEN=0 gemeldet" "$(cat "$TMP/log")"

# --- 13) The language comes from the instance's .env (the timer has no MORFIRA_LANG) ---
printf 'MORFIRA_DEFAULT_LOCALE=en\n' > "$TMP/en.env"
lauf "$TMP/z13" DB_KANDIDATEN= APPS_KANDIDAT=$'morfira-apps-backend-1\n' MORFIRA_LANG= ENV_FILE="$TMP/en.env"
grep -q 'ERROR: no running database container' "$TMP/out" && grep -q 'no running database container' "$TMP/meldung" 2>/dev/null \
  && ok "an English instance gets English log lines and an English report" \
  || bad "English instance: German output" "$(cat "$TMP/out"; cat "$TMP/meldung" 2>/dev/null)"

echo "== $PASS/$TOTAL =="
[[ "$PASS" == "$TOTAL" ]]
