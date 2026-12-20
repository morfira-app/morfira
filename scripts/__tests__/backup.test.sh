#!/usr/bin/env bash
# Guard for scripts/backup.sh (and the read path in restore.sh): the backup is readable only by the
# operator, does not grow without limit and never takes the rollback point away from upgrade.sh.
#
# Why: a backup contains the whole database and, in `env.backup`, every key of the instance.
# Until 2026-09-24 `db.dump` was created with 664, the archives belonged to root with 644, everything in the repo tree
# and without a retention limit (164 backups on a production instance).
#
# `docker` is imitated here — what is checked is what the script does with the files, not Postgres.
#
#   Usage: scripts/__tests__/backup.test.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
REPO="$PWD"

PASS=0; TOTAL=0
ok()  { TOTAL=$((TOTAL+1)); PASS=$((PASS+1)); echo "  ✓ $1"; }
bad() { TOTAL=$((TOTAL+1)); echo "  ✗ $1"; echo "      erwartet: $2"; echo "      bekommen: $3"; }
is()  { [[ "$2" == "$3" ]] && ok "$1" || bad "$1" "$3" "$2"; }
modus() { stat -c '%a' "$1" 2>/dev/null || echo fehlt; }

TMP="$(mktemp -d)"
# A gpg agent for the throwaway keyring must not outlive the run.
trap 'GNUPGHOME="$TMP/gnupg" gpgconf --kill gpg-agent >/dev/null 2>&1; rm -rf "$TMP"' EXIT
DB_IMAGE="pgvector/pgvector:0.8.2-pg16@sha256:$(printf '0%.0s' {1..64})"

# --- imitated docker ---
mkdir -p "$TMP/bin"
cat > "$TMP/bin/docker" <<EOF
#!/usr/bin/env bash
echo "\$*" >> "\$DOCKER_LOG"
case "\$1" in
  compose)
    if [[ " \$* " == *" ps -q "* ]]; then svc="\${*: -1}"; echo "ct-\$svc"; fi
    exit 0 ;;
  inspect) echo "$DB_IMAGE" ;;
  ps) [[ "\${STUB_TLS:-0}" == "1" ]] && echo "ct-tls-proxy"; exit 0 ;;
  exec) printf 'DUMP' ;;
  run)
    if [[ " \$* " == *" /data/caddy/pki "* ]]; then
      [[ "\${STUB_CA_FEHLT:-0}" == "1" ]] && exit 2
      printf 'CA-ARCHIV mit -----BEGIN EC PRIVATE KEY-----'; exit 0
    fi
    [[ "\${STUB_TAR_FAIL:-0}" == "1" ]] && { printf 'halb'; exit 2; }
    printf 'ARCHIV' ;;
esac
EOF
chmod +x "$TMP/bin/docker"
export PATH="$TMP/bin:$PATH"

# A suite in miniature: backup.sh + library + .env, nothing else is needed. Sets S and
# DOCKER_LOG — without a subshell, otherwise the log path would never reach the imitated docker.
sandbox() {
  local d="$TMP/$1"
  mkdir -p "$d/scripts/lib"
  cp "$REPO/scripts/backup.sh" "$d/scripts/"
  cp "$REPO/scripts/lib/env-file.sh" "$REPO/scripts/lib/sicherungen.sh" "$REPO/scripts/lib/texte.sh" "$d/scripts/lib/"
  cp -r "$REPO/scripts/lib/texte" "$d/scripts/lib/"
  printf 'DB_USER=morfira\nDB_NAME=morfira\nDB_PASSWORD=probe\n' > "$d/.env"
  chmod 600 "$d/.env"
  export DOCKER_LOG="$d/docker.log"
  : > "$DOCKER_LOG"
  S="$d"
}
neueste() { find "$1/backups" -mindepth 1 -maxdepth 1 -type d -name 'morfira-2*' | sort | tail -1; }

echo "== backup =="

# --- 1. Permissions: only the owner, also for older backups in the same folder ---
sandbox rechte
mkdir -p "$S/backups/morfira-20250101-000000"
chmod 775 "$S/backups" "$S/backups/morfira-20250101-000000"
printf 'alt' > "$S/backups/morfira-20250101-000000/db.dump"; chmod 644 "$S/backups/morfira-20250101-000000/db.dump"
( cd "$S" && umask 002 && scripts/backup.sh > "$TMP/out1" 2>&1 ); rc=$?
is "Sicherung läuft durch"                    "$rc" "0"
N="$(neueste "$S")"
is "backups/ nur für den Besitzer (700)"      "$(modus "$S/backups")" "700"
is "Sicherungsordner 700"                     "$(modus "$N")" "700"
for f in db.dump apps_resources.tgz core_data.tgz env.backup MANIFEST.txt; do
  is "$f nur für den Besitzer (600)"          "$(modus "$N/$f")" "600"
done
is "Archiv kommt als Datenstrom auf den Host" "$(cat "$N/apps_resources.tgz")" "ARCHIV"
is "Archiv gehört dem Aufrufer"               "$(stat -c '%U' "$N/core_data.tgz")" "$(id -un)"
grep -q -- "run --rm --volumes-from ct-apps-backend $DB_IMAGE tar czf - " "$DOCKER_LOG" \
  && ok "Werkzeug-Abbild = Abbild der laufenden DB" || bad "Werkzeug-Abbild = DB-Abbild" "$DB_IMAGE" "$(grep '^run' "$DOCKER_LOG")"
grep -q -- '-v ' "$DOCKER_LOG" && bad "kein Bind-Mount in den Sicherungsordner" "ohne -v" "$(grep -- '-v ' "$DOCKER_LOG")" \
  || ok "kein Bind-Mount in den Sicherungsordner"

# --- 2. Retention: the newest N, only the own name pattern, the new one counts ---
sandbox aufbewahrung
mkdir -p "$S/backups"
for d in 01 02 03 04 05 06; do mkdir -p "$S/backups/morfira-202501${d}-120000"; done
mkdir -p "$S/backups/morfira-vor-migration"
( cd "$S" && BACKUP_KEEP=3 scripts/backup.sh > "$TMP/out2" 2>&1 ); rc=$?
is "mit BACKUP_KEEP=3 läuft durch"            "$rc" "0"
is "genau 3 datierte Sicherungen übrig"       "$(find "$S/backups" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/morfira-[0-9]{8}-[0-9]{6}' | wc -l | tr -d ' ')" "3"
[[ -d "$S/backups/morfira-20250106-120000" && -d "$S/backups/morfira-20250105-120000" ]] \
  && ok "die jüngsten alten bleiben" || bad "die jüngsten alten bleiben" "…05 und …06" "$(ls "$S/backups")"
[[ -d "$S/backups/morfira-vor-migration" ]] && ok "umbenannte Sicherung bleibt unberührt" || bad "umbenannte Sicherung bleibt" "vorhanden" "gelöscht"
# The selection that upgrade.sh makes for its rollback — read from upgrade.sh itself, not
# imitated. It must be the new backup and exist; a folder named by hand
# (`morfira-vor-migration`) sorts behind every digit and was the choice until 2026-09-24.
auswahl="$(grep -m1 '^ *BACKUP_PATH="\$(suite_sicherungen_nach_zeit ' "$REPO/scripts/upgrade.sh" | sed 's/^ *//')"
rollback="$(cd "$S" && . scripts/lib/sicherungen.sh && eval "$auswahl" && printf '%s' "$BACKUP_PATH")"
[[ "$rollback" != "backups/morfira-vor-migration" && -f "$S/$rollback/db.dump" ]] \
  && ok "upgrade.sh fände seinen Rollback-Punkt ($rollback)" || bad "Rollback-Punkt" "neue Sicherung mit db.dump" "$rollback"

sandbox einzeln
mkdir -p "$S/backups/morfira-20250101-120000"
( cd "$S" && BACKUP_KEEP=1 scripts/backup.sh > /dev/null 2>&1 )
is "BACKUP_KEEP=1: nur die neue bleibt"       "$(find "$S/backups" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')" "1"
[[ -f "$(neueste "$S")/db.dump" ]] && ok "…und sie ist vollständig" || bad "…vollständig" "db.dump" "fehlt"

sandbox alle
for d in 01 02 03; do mkdir -p "$S/backups/morfira-202501${d}-120000"; done
( cd "$S" && BACKUP_KEEP=0 scripts/backup.sh > /dev/null 2>&1 )
is "BACKUP_KEEP=0: nichts gelöscht"           "$(find "$S/backups" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')" "4"

sandbox vorgabe
for d in $(seq -w 1 20); do mkdir -p "$S/backups/morfira-202501${d}-120000"; done
( cd "$S" && scripts/backup.sh > /dev/null 2>&1 )
is "Vorgabe behält 14"                        "$(find "$S/backups" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')" "14"

# --- 3. Fail loudly instead of backing up halfway ---
sandbox ungueltig
( cd "$S" && BACKUP_KEEP=viele scripts/backup.sh > "$TMP/out3" 2>&1 ); rc=$?
[[ $rc -ne 0 ]] && ok "ungültiges BACKUP_KEEP bricht ab" || bad "ungültiges BACKUP_KEEP bricht ab" "Rückgabe ≠ 0" "0"
[[ ! -d "$S/backups" || -z "$(ls -A "$S/backups")" ]] && ok "…bevor etwas geschrieben ist" || bad "…vorher" "kein Sicherungsordner" "$(ls "$S/backups")"

sandbox tarfehler
( cd "$S" && STUB_TAR_FAIL=1 scripts/backup.sh > /dev/null 2>&1 ); rc=$?
is "leeres Volume: Sicherung läuft trotzdem durch" "$rc" "0"
[[ ! -e "$(neueste "$S")/apps_resources.tgz" ]] && ok "…ohne halbes Archiv" || bad "…ohne halbes Archiv" "keine Datei" "$(cat "$(neueste "$S")/apps_resources.tgz")"

# --- 4. Optional: .env encrypted (only if gpg is present) ---
if command -v gpg >/dev/null; then
  export GNUPGHOME="$TMP/gnupg"; mkdir -p "$GNUPGHOME"; chmod 700 "$GNUPGHOME"
  gpg --batch --passphrase '' --quick-gen-key 'Probe Sicherung <probe@example.invalid>' default default never >/dev/null 2>&1
  sandbox gpg
  ( cd "$S" && BACKUP_GPG_RECIPIENT=probe@example.invalid scripts/backup.sh > "$TMP/out4" 2>&1 ); rc=$?
  is "mit gpg: Sicherung läuft durch"         "$rc" "0"
  N="$(neueste "$S")"
  [[ -f "$N/env.backup.gpg" && ! -e "$N/env.backup" ]] && ok "…env.backup nur verschlüsselt" || bad "…nur verschlüsselt" "env.backup.gpg ohne env.backup" "$(ls "$N")"
  is "…und entschlüsselbar"                   "$(gpg --batch --quiet --decrypt "$N/env.backup.gpg" 2>/dev/null)" "$(cat "$S/.env")"

  # --- The CA of the HTTPS proxy (Apps ADR 0586): only encrypted, otherwise not at all ---
  sandbox ca
  ( cd "$S" && STUB_TLS=1 BACKUP_GPG_RECIPIENT=probe@example.invalid scripts/backup.sh > "$TMP/out-ca" 2>&1 ); rc=$?
  is "CA: Sicherung läuft durch"              "$rc" "0"
  N="$(neueste "$S")"
  is "CA: tls_ca.tgz.gpg nur für den Besitzer" "$(modus "$N/tls_ca.tgz.gpg")" "600"
  grep -aq 'PRIVATE KEY' "$N/tls_ca.tgz.gpg" && bad "CA: kein Klartext-Schlüssel in der Datei" "verschlüsselt" "Klartext gefunden" \
    || ok "CA: kein Klartext-Schlüssel in der Datei"
  is "CA: entschlüsselbar zum Archiv aus dem Proxy" "$(gpg --batch --quiet --decrypt "$N/tls_ca.tgz.gpg" 2>/dev/null)" "CA-ARCHIV mit -----BEGIN EC PRIVATE KEY-----"
  grep -q -- "run --rm --volumes-from ct-tls-proxy $DB_IMAGE tar czf - -C /data/caddy/pki authorities" "$DOCKER_LOG" \
    && ok "CA: Datenstrom aus dem Proxy, Werkzeug = DB-Abbild" || bad "CA: Datenstrom" "tar aus ct-tls-proxy" "$(grep '^run' "$DOCKER_LOG")"
  grep -q '^tls-ca:' "$N/MANIFEST.txt" && ok "CA: im MANIFEST genannt" || bad "CA: MANIFEST" "tls-ca:" "$(cat "$N/MANIFEST.txt")"

  sandbox ca-ohne-gpg
  ( cd "$S" && STUB_TLS=1 scripts/backup.sh > "$TMP/out-ca2" 2>&1 ); rc=$?
  is "CA ohne gpg: Sicherung läuft durch"     "$rc" "0"
  N="$(neueste "$S")"
  [[ -z "$(find "$N" -name 'tls_ca*')" ]] && ok "CA ohne gpg: nichts von der CA in der Sicherung" || bad "CA ohne gpg" "keine tls_ca-Datei" "$(ls "$N")"
  grep -q -- '--volumes-from ct-tls-proxy' "$DOCKER_LOG" && bad "CA ohne gpg: Proxy gar nicht angefasst" "kein Lesen" "gelesen" \
    || ok "CA ohne gpg: Proxy gar nicht angefasst"
  grep -q 'NICHT gesichert' "$TMP/out-ca2" && ok "CA ohne gpg: sagt es laut" || bad "CA ohne gpg: Hinweis" "NICHT gesichert" "$(cat "$TMP/out-ca2")"

  sandbox ca-fehlt
  ( cd "$S" && STUB_TLS=1 STUB_CA_FEHLT=1 BACKUP_GPG_RECIPIENT=probe@example.invalid scripts/backup.sh > /dev/null 2>&1 ); rc=$?
  is "Proxy ohne eigene CA (Let's Encrypt): läuft durch" "$rc" "0"
  [[ ! -e "$(neueste "$S")/tls_ca.tgz.gpg" ]] && ok "…ohne leere oder halbe CA-Datei" || bad "…ohne CA-Datei" "keine Datei" "vorhanden"

  sandbox ohne-tls
  ( cd "$S" && BACKUP_GPG_RECIPIENT=probe@example.invalid scripts/backup.sh > "$TMP/out-ca3" 2>&1 )
  [[ ! -e "$(neueste "$S")/tls_ca.tgz.gpg" ]] && ! grep -q 'Zertifizierungsstelle' "$TMP/out-ca3" \
    && ok "ohne HTTPS-Proxy: kein CA-Teil, kein Hinweis" || bad "ohne HTTPS-Proxy" "still" "$(cat "$TMP/out-ca3")"

  sandbox gpg-fremd
  ( cd "$S" && BACKUP_GPG_RECIPIENT=unbekannt@example.invalid scripts/backup.sh > /dev/null 2>&1 ); rc=$?
  [[ $rc -ne 0 && ! -d "$S/backups" ]] && ok "unbekannter Empfänger bricht vor dem Sichern ab" || bad "unbekannter Empfänger" "Abbruch ohne Ordner" "rc=$rc"
else
  echo "  ⚠ gpg fehlt — Verschlüsselung nicht geprüft."
fi

# --- 5. restore.sh reads the archives readable only by the owner as a data stream ---
R="$REPO/scripts/restore.sh"
grep -q 'tar xzf - ' "$R" && ok "restore.sh entpackt aus dem Datenstrom" || bad "restore.sh Datenstrom" "tar xzf -" "nicht gefunden"
grep -q -- '-v "$PWD/$SRC"' "$R" && bad "restore.sh ohne Bind-Mount der Sicherung" "kein -v \$PWD/\$SRC" "vorhanden" || ok "restore.sh ohne Bind-Mount der Sicherung"
# --- 6. restore-ca.sh: only with a backup of the CA, discards the issued certificates ---
RC="$REPO/scripts/restore-ca.sh"
sandbox restore-ca
cp "$RC" "$S/scripts/"
mkdir -p "$S/backups/morfira-20260101-000000"
( cd "$S" && scripts/restore-ca.sh backups/morfira-20260101-000000 --yes > "$TMP/out-rc" 2>&1 ); rc=$?
[[ $rc -ne 0 ]] && grep -q 'tls_ca.tgz.gpg fehlt' "$TMP/out-rc" \
  && ok "restore-ca.sh: ohne gesicherte CA klarer Abbruch" || bad "restore-ca.sh ohne CA" "Abbruch mit Grund" "rc=$rc $(cat "$TMP/out-rc")"
[[ ! -s "$DOCKER_LOG" ]] && ok "…bevor Docker angefasst wird" || bad "…vor Docker" "kein Aufruf" "$(cat "$DOCKER_LOG")"
grep -q 'rm -rf /data/caddy/certificates/local' "$RC" \
  && ok "restore-ca.sh verwirft die Zertifikate der falschen CA (Spike V3)" || bad "restore-ca.sh Zertifikate" "certificates/local weg" "fehlt"
grep -q 'suite_detect_runtime' "$RC" && ok "restore-ca.sh liest die Bauform des Bündels" || bad "restore-ca.sh Bauform" "suite_detect_runtime" "fehlt"

# --- 7. The language of the instance: an English .env gets English output (scripts/lib/texte.sh) ---
sandbox englisch
printf 'MORFIRA_DEFAULT_LOCALE=en\n' >> "$S/.env"
( cd "$S" && scripts/backup.sh > "$TMP/out-en" 2>&1 ); rc=$?
[[ $rc -eq 0 ]] && grep -q '^== Backup complete' "$TMP/out-en" && ! grep -q 'fertig' "$TMP/out-en" \
  && ok "English instance: backup.sh speaks English" || bad "English instance: backup.sh speaks English" "== Backup complete …" "rc=$rc $(cat "$TMP/out-en")"
cp "$RC" "$S/scripts/"
mkdir -p "$S/backups/morfira-20260101-000000"
( cd "$S" && scripts/restore-ca.sh backups/morfira-20260101-000000 --yes > "$TMP/out-rc-en" 2>&1 )
grep -q 'tls_ca.tgz.gpg is missing' "$TMP/out-rc-en" \
  && ok "English instance: restore-ca.sh speaks English" || bad "English instance: restore-ca.sh speaks English" "… is missing …" "$(cat "$TMP/out-rc-en")"

is "kein fest genanntes DB-Abbild in den Betriebsskripten" \
  "$(grep -ln 'pgvector/pgvector:' "$REPO"/scripts/*.sh 2>/dev/null | tr '\n' ' ')" ""

echo "== $PASS/$TOTAL =="
[[ "$PASS" == "$TOTAL" ]]
